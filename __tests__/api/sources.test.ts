// @vitest-environment node
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import app from "@/server/app";
import { db } from "@/server/db";
import {
  boards,
  calendarSubscriptions,
  newsFeeds,
  users,
  widgets,
} from "@/server/db/schema";
import { SafeFetchError, safeFetch } from "@/server/net/safe-fetch";
import {
  getGoogleCalendarAccessToken,
  type GoogleCalendarTokenResult,
} from "@/server/services/google-calendar-auth";
import {
  fetchGoogleCalendarEntry,
  fetchGoogleCalendarEvents,
  fetchGoogleCalendarList,
  GoogleCalendarApiError,
  type GoogleCalendarParsedEvent,
} from "@/server/sources/google-calendar";

import { loginAs } from "../helpers/test-auth";

// DB を、テスト用の DB（PGlite）に差し替える。Better Auth も同じ DB を使う
vi.mock("@/server/db", async () => {
  const { createTestDb } = await import("../helpers/test-db");
  return { db: await createTestDb() };
});

// 外の URL は読みに行かず、URL ごとに決めた中身を返す（URL の確認は本物を使う）
const pages = vi.hoisted(
  () => new Map<string, { text: string; contentType?: string } | Error>(),
);
vi.mock("@/server/net/safe-fetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/net/safe-fetch")>();
  return {
    ...actual,
    safeFetch: vi.fn(async (rawUrl: string) => {
      const url = actual.parsePublicUrl(rawUrl).href;
      const page = pages.get(url);
      if (!page) {
        throw new actual.SafeFetchError("not_found", "サイトが見つかりません");
      }
      if (page instanceof Error) throw page;
      return { url, contentType: page.contentType ?? "", text: page.text };
    }),
  };
});

// Google カレンダー連携のトークン取得と API 呼び出しを差し替える
const googleState = vi.hoisted(() => ({
  token: { ok: false, status: "not_connected" } as GoogleCalendarTokenResult,
  calendars: [] as { id: string; name: string; primary: boolean }[],
  listError: null as Error | null,
  entries: new Map<
    string,
    { id: string; name: string; primary: boolean } | Error
  >(),
  events: new Map<string, GoogleCalendarParsedEvent[] | Error>(),
}));
vi.mock("@/server/services/google-calendar-auth", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/server/services/google-calendar-auth")
    >();
  return {
    ...actual,
    getGoogleCalendarAccessToken: vi.fn(async () => googleState.token),
  };
});
vi.mock("@/server/sources/google-calendar", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/sources/google-calendar")>();
  return {
    ...actual,
    fetchGoogleCalendarList: vi.fn(async () => {
      if (googleState.listError) throw googleState.listError;
      return googleState.calendars;
    }),
    fetchGoogleCalendarEntry: vi.fn(async (_token: string, id: string) => {
      const entry = googleState.entries.get(id);
      if (!entry) {
        throw new actual.GoogleCalendarApiError(
          "not_found",
          "カレンダーが見つかりません",
          { status: 404 },
        );
      }
      if (entry instanceof Error) throw entry;
      return entry;
    }),
    fetchGoogleCalendarEvents: vi.fn(async (_token: string, id: string) => {
      const result = googleState.events.get(id);
      if (result instanceof Error) throw result;
      return result ?? [];
    }),
  };
});

const userId = "user_1";
const otherUserId = "user_2";
const CALENDAR_URL =
  "https://calendar.example.com/calendar/ical/me/private-secret/basic.ics";

type Widget = { id: string; type: string };

let headers: Headers;
let boardId: string;
let byType: Record<string, Widget>;

function send(method: string, path: string, body?: unknown, h = headers) {
  const requestHeaders = new Headers(h);
  requestHeaders.set("Origin", "http://localhost");
  if (body !== undefined) {
    requestHeaders.set("Content-Type", "application/json");
  }
  return app.request(path, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function ics(name: string, ...events: string[][]) {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `X-WR-CALNAME:${name}`,
    ...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]),
    "END:VCALENDAR",
  ].join("\r\n");
}

function rss(title: string, ...items: [string, string, string][]) {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title>${items
    .map(
      ([itemTitle, link, date]) =>
        `<item><title>${itemTitle}</title><link>${link}</link><pubDate>${date}</pubDate></item>`,
    )
    .join("")}</channel></rss>`;
}

// 読めなかったときのログ（Cloud Run に出す1行の JSON）を受け取る
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.stubEnv("ENCRYPTION_KEY", btoa("k".repeat(32)));
  pages.clear();
  vi.mocked(safeFetch).mockClear();
  googleState.token = { ok: false, status: "not_connected" };
  googleState.calendars = [];
  googleState.listError = null;
  googleState.entries.clear();
  googleState.events.clear();
  vi.mocked(getGoogleCalendarAccessToken).mockClear();
  vi.mocked(fetchGoogleCalendarList).mockClear();
  vi.mocked(fetchGoogleCalendarEntry).mockClear();
  vi.mocked(fetchGoogleCalendarEvents).mockClear();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await db.insert(users).values([
    {
      id: userId,
      name: "Taro",
      email: "taro@example.com",
      termsAcceptedAt: new Date(),
    },
    {
      id: otherUserId,
      name: "Hanako",
      email: "hanako@example.com",
      termsAcceptedAt: new Date(),
    },
  ]);
  headers = await loginAs(userId);
  // ワークデスクには、天気・カレンダー・ニュースが入っている
  const board = await (
    await send("POST", "/api/boards", { templateId: "workdesk" })
  ).json();
  boardId = board.id;
  byType = Object.fromEntries(board.widgets.map((w: Widget) => [w.type, w]));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  warn.mockRestore();
  await db.delete(users);
});

async function boardWidget(type: string) {
  const board = await (await send("GET", `/api/boards/${boardId}`)).json();
  return board.widgets.find((w: Widget) => w.type === type);
}

describe("POST /api/boards（地域）", () => {
  test("選んだ地域を、天気のウィジェットの設定に入れる", async () => {
    await db.delete(users).where(eq(users.id, otherUserId));
    await db.insert(users).values({
      id: otherUserId,
      name: "Hanako",
      email: "hanako@example.com",
      termsAcceptedAt: new Date(),
    });
    const other = await loginAs(otherUserId);
    const location = {
      name: "渋谷",
      region: "東京都 渋谷区",
      latitude: 35.6589,
      longitude: 139.70665,
    };
    const res = await send(
      "POST",
      "/api/boards",
      { templateId: "basic", location },
      other,
    );
    expect(res.status).toBe(201);
    const board = await res.json();
    const weather = board.widgets.find((w: Widget) => w.type === "weather");
    expect(weather.settings.location).toEqual(location);
    expect(weather.settings.refreshMinutes).toBe(30);
  });
});

describe("カレンダーの購読先", () => {
  const path = () =>
    `/api/widgets/${byType.calendar!.id}/calendar-subscriptions`;

  test("iCal として読めたら登録し、URL は暗号化して保存し、返さない", async () => {
    pages.set(CALENDAR_URL, { text: ics("仕事") });
    const res = await send("POST", path(), { url: CALENDAR_URL });
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created).toEqual({
      id: expect.any(String),
      source: "ical",
      googleCalendarId: null,
      name: "仕事",
      color: "blue",
      visible: true,
      lastFetchedAt: expect.any(String),
      lastError: null,
    });

    const [row] = await db
      .select({ urlEncrypted: calendarSubscriptions.urlEncrypted })
      .from(calendarSubscriptions);
    expect(row!.urlEncrypted).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(row!.urlEncrypted!)).not.toContain(
      "private-secret",
    );

    // ボードの中身にも、URL は入らない
    const widget = await boardWidget("calendar");
    expect(widget.calendarSubscriptions).toEqual([created]);
    expect(JSON.stringify(widget)).not.toContain("private-secret");
  });

  test("webcal:// も受け付け、2つめには別の色を付ける", async () => {
    pages.set(CALENDAR_URL, { text: ics("仕事") });
    pages.set("https://calendar.example.com/family.ics", {
      text: ics("家族"),
    });
    await send("POST", path(), { url: CALENDAR_URL });
    const res = await send("POST", path(), {
      url: "webcal://calendar.example.com/family.ics",
    });
    expect(res.status).toBe(201);
    expect((await res.json()).color).toBe("green");
  });

  test("https でない・内側の URL は 400、読めない・iCal でないものは 422", async () => {
    let res = await send("POST", path(), { url: "http://example.com/a.ics" });
    expect(res.status).toBe(400);
    res = await send("POST", path(), { url: "https://localhost/a.ics" });
    expect(res.status).toBe(400);

    res = await send("POST", path(), { url: "https://example.com/none.ics" });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("fetch_failed");

    pages.set("https://example.com/page", { text: "<html></html>" });
    res = await send("POST", path(), { url: "https://example.com/page" });
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toBe("iCal の形式ではありません");
    expect(await db.select().from(calendarSubscriptions)).toHaveLength(0);
  });

  test("カレンダーでないウィジェットには 400、他人のウィジェットは 404", async () => {
    pages.set(CALENDAR_URL, { text: ics("仕事") });
    let res = await send(
      "POST",
      `/api/widgets/${byType.weather!.id}/calendar-subscriptions`,
      { url: CALENDAR_URL },
    );
    expect(res.status).toBe(400);
    res = await send(
      "POST",
      path(),
      { url: CALENDAR_URL },
      await loginAs(otherUserId),
    );
    expect(res.status).toBe(404);
  });

  test("10個までしか登録できない", async () => {
    for (let i = 0; i < 10; i++) {
      const url = `https://calendar.example.com/${i}.ics`;
      pages.set(url, { text: ics(`カレンダー${i}`) });
      expect((await send("POST", path(), { url })).status).toBe(201);
    }
    pages.set(CALENDAR_URL, { text: ics("11個め") });
    const res = await send("POST", path(), { url: CALENDAR_URL });
    expect(res.status).toBe(400);
  });

  test("名前と色を変え、登録をやめられる。他人のものは 404", async () => {
    pages.set(CALENDAR_URL, { text: ics("仕事") });
    const { id } = await (
      await send("POST", path(), { url: CALENDAR_URL })
    ).json();

    let res = await send("PATCH", `/api/calendar-subscriptions/${id}`, {
      name: "  会社 ",
      color: "purple",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: "会社", color: "purple" });

    res = await send("PATCH", `/api/calendar-subscriptions/${id}`, {});
    expect(res.status).toBe(400);

    const other = await loginAs(otherUserId);
    res = await send(
      "DELETE",
      `/api/calendar-subscriptions/${id}`,
      undefined,
      other,
    );
    expect(res.status).toBe(404);

    res = await send("DELETE", `/api/calendar-subscriptions/${id}`);
    expect(res.status).toBe(204);
    expect(await db.select().from(calendarSubscriptions)).toHaveLength(0);
  });
});

describe("GET /api/widgets/:widgetId/calendar-events", () => {
  const eventsPath = (query: string) =>
    `/api/widgets/${byType.calendar!.id}/calendar-events?${query}`;

  test("登録したカレンダーの予定をまとめて返し、読めなかったものは理由を残す", async () => {
    pages.set(CALENDAR_URL, {
      text: ics(
        "仕事",
        [
          "UID:1",
          "SUMMARY:チーム定例",
          "DTSTART:20261106T010000Z",
          "DTEND:20261106T020000Z",
        ],
        ["UID:2", "SUMMARY:来年", "DTSTART:20270106T010000Z"],
      ),
    });
    pages.set("https://calendar.example.com/gym.ics", { text: ics("ジム") });
    const work = await (
      await send(
        "POST",
        `/api/widgets/${byType.calendar!.id}/calendar-subscriptions`,
        { url: CALENDAR_URL },
      )
    ).json();
    const gym = await (
      await send(
        "POST",
        `/api/widgets/${byType.calendar!.id}/calendar-subscriptions`,
        { url: "https://calendar.example.com/gym.ics" },
      )
    ).json();
    // ジムのカレンダーが読めなくなった
    pages.set(
      "https://calendar.example.com/gym.ics",
      new SafeFetchError("timeout", "時間内に応答がありません"),
    );

    const res = await send("GET", eventsPath("from=2026-11-01&to=2026-12-05"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.events).toEqual([
      {
        id: expect.any(String),
        subscriptionId: work.id,
        title: "チーム定例",
        start: "2026-11-06T01:00:00.000Z",
        end: "2026-11-06T02:00:00.000Z",
        allDay: false,
      },
    ]);
    expect(body.subscriptions).toEqual([
      expect.objectContaining({ id: work.id, lastError: null }),
      expect.objectContaining({
        id: gym.id,
        lastError: "時間内に応答がありません",
      }),
    ]);
    // 読めなかったことは、ボードの中身（編集のパネル）にも出る
    const widget = await boardWidget("calendar");
    expect(widget.calendarSubscriptions[1].lastError).toBe(
      "時間内に応答がありません",
    );
    // Google カレンダーではないので、開く先はない
    expect(body.googleCalendars).toEqual([]);
  });

  test("Google カレンダーなら、開くときのアカウントを返す（予定を読めなくても）", async () => {
    const mainUrl =
      "https://calendar.google.com/calendar/ical/taro%40gmail.com/private-secret/basic.ics";
    const groupUrl =
      "https://calendar.google.com/calendar/ical/abc%40group.calendar.google.com/private-secret/basic.ics";
    pages.set(mainUrl, { text: ics("Taro") });
    pages.set(groupUrl, { text: ics("家族") });
    const add = async (url: string) =>
      (
        await send(
          "POST",
          `/api/widgets/${byType.calendar!.id}/calendar-subscriptions`,
          { url },
        )
      ).json();
    const main = await add(mainUrl);
    const group = await add(groupUrl);
    // メインのカレンダーが読めなくなった
    pages.set(
      mainUrl,
      new SafeFetchError("timeout", "時間内に応答がありません"),
    );

    const res = await send("GET", eventsPath("from=2026-11-01&to=2026-12-05"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.googleCalendars).toEqual([
      { subscriptionId: main.id, account: "taro@gmail.com" },
      { subscriptionId: group.id, account: null },
    ]);
    // iCal の URL そのものは返さない
    expect(JSON.stringify(body)).not.toContain("private-secret");
  });

  test("隠したカレンダーは読まず、予定も返さない", async () => {
    const mainUrl =
      "https://calendar.google.com/calendar/ical/taro%40gmail.com/private-secret/basic.ics";
    pages.set(CALENDAR_URL, {
      text: ics("仕事", [
        "UID:1",
        "SUMMARY:チーム定例",
        "DTSTART:20261106T010000Z",
        "DTEND:20261106T020000Z",
      ]),
    });
    pages.set(mainUrl, { text: ics("Taro") });
    const add = async (url: string) =>
      (
        await send(
          "POST",
          `/api/widgets/${byType.calendar!.id}/calendar-subscriptions`,
          { url },
        )
      ).json();
    const work = await add(CALENDAR_URL);
    const main = await add(mainUrl);

    const hidden = await send(
      "PATCH",
      `/api/calendar-subscriptions/${work.id}`,
      {
        visible: false,
      },
    );
    expect(hidden.status).toBe(200);
    expect(await hidden.json()).toMatchObject({ id: work.id, visible: false });
    const widget = await boardWidget("calendar");
    expect(
      widget.calendarSubscriptions.map((s: { visible: boolean }) => s.visible),
    ).toEqual([false, true]);

    // 仕事のカレンダーが読めなくなっても、隠しているので読みに行かない
    pages.set(CALENDAR_URL, new Error("読まないはず"));
    const res = await send("GET", eventsPath("from=2026-11-01&to=2026-12-05"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.subscriptions.map((s: { id: string }) => s.id)).toEqual([
      main.id,
    ]);
    expect(body.events).toEqual([]);
    // 隠したカレンダーは、Google カレンダーを開く対象にも出ない
    expect(body.googleCalendars).toEqual([
      { subscriptionId: main.id, account: "taro@gmail.com" },
    ]);

    // 表示に戻せる
    const shown = await send(
      "PATCH",
      `/api/calendar-subscriptions/${work.id}`,
      {
        visible: true,
      },
    );
    expect((await shown.json()).visible).toBe(true);
  });

  test("subscriptions を渡すと、そのカレンダーを読む（隠したままでも）", async () => {
    pages.set(CALENDAR_URL, {
      text: ics("仕事", [
        "UID:1",
        "SUMMARY:チーム定例",
        "DTSTART:20261106T010000Z",
        "DTEND:20261106T020000Z",
      ]),
    });
    const work = await (
      await send(
        "POST",
        `/api/widgets/${byType.calendar!.id}/calendar-subscriptions`,
        { url: CALENDAR_URL },
      )
    ).json();
    await send("PATCH", `/api/calendar-subscriptions/${work.id}`, {
      visible: false,
    });

    // 画面で表示に戻した直後（保存が終わる前）でも、仕事を読む
    const res = await send(
      "GET",
      eventsPath(`from=2026-11-01&to=2026-12-05&subscriptions=${work.id}`),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.events.map((event: { title: string }) => event.title)).toEqual([
      "チーム定例",
    ]);
    // ほかのウィジェットのカレンダーの ID は無視する
    // （別のボードのカレンダーに、実際に購読を入れて試す）
    const [otherBoard] = await db
      .insert(boards)
      .values({ userId, name: "別のボード" })
      .returning({ id: boards.id });
    const [otherWidget] = await db
      .insert(widgets)
      .values({ boardId: otherBoard!.id, type: "calendar" })
      .returning({ id: widgets.id });
    const [otherSubscription] = await db
      .insert(calendarSubscriptions)
      .values({
        widgetId: otherWidget!.id,
        source: "google",
        googleCalendarId: "other@example.com",
        name: "別のカレンダー",
        color: "blue",
      })
      .returning({ id: calendarSubscriptions.id });
    const missing = await send(
      "GET",
      eventsPath(
        `from=2026-11-01&to=2026-12-05&subscriptions=${otherSubscription!.id}`,
      ),
    );
    expect((await missing.json()).events).toEqual([]);
  });

  describe("「多すぎる」と断られたとき", () => {
    const tooMany = (retryAfter: string | null = null) =>
      new SafeFetchError("http_error", "読み込めませんでした（429）", {
        status: 429,
        retryAfter,
      });
    const range = "from=2026-11-01&to=2026-12-05";

    async function subscribe() {
      pages.set(CALENDAR_URL, {
        text: ics("仕事", [
          "UID:1",
          "SUMMARY:チーム定例",
          "DTSTART:20261106T010000Z",
          "DTEND:20261106T020000Z",
        ]),
      });
      return (
        await send(
          "POST",
          `/api/widgets/${byType.calendar!.id}/calendar-subscriptions`,
          { url: CALENDAR_URL },
        )
      ).json() as Promise<{ id: string }>;
    }

    async function row() {
      const [found] = await db
        .select({
          retryAt: calendarSubscriptions.retryAt,
          rateLimitCount: calendarSubscriptions.rateLimitCount,
          lastError: calendarSubscriptions.lastError,
        })
        .from(calendarSubscriptions);
      return found!;
    }

    // 次に読みに行ってよい日時が、今から何分後か
    async function waitMinutes() {
      const { retryAt } = await row();
      return Math.round((retryAt!.getTime() - Date.now()) / 60_000);
    }

    // 待つ時間を過ぎたことにする
    async function passWait() {
      await db
        .update(calendarSubscriptions)
        .set({ retryAt: new Date(Date.now() - 1000) });
    }

    const fetchCount = () => vi.mocked(safeFetch).mock.calls.length;

    test("待つあいだは読みに行かずに理由を返し、待ったあとは読み直す", async () => {
      const work = await subscribe();
      pages.set(CALENDAR_URL, tooMany());

      let body = await (await send("GET", eventsPath(range))).json();
      expect(body.events).toEqual([]);
      expect(body.subscriptions).toEqual([
        expect.objectContaining({
          id: work.id,
          lastError: "読み込めませんでした（429）",
        }),
      ]);
      expect(await waitMinutes()).toBe(30);
      expect((await row()).rateLimitCount).toBe(1);

      // 待つあいだは、何度開いても読みに行かない
      const before = fetchCount();
      body = await (await send("GET", eventsPath(range))).json();
      expect(fetchCount()).toBe(before);
      expect(body.subscriptions[0].lastError).toBe(
        "読み込めませんでした（429）",
      );

      // 待ったあとに読めたら、予定を返し、待つ時間と回数を戻す
      await passWait();
      pages.set(CALENDAR_URL, {
        text: ics("仕事", [
          "UID:1",
          "SUMMARY:チーム定例",
          "DTSTART:20261106T010000Z",
          "DTEND:20261106T020000Z",
        ]),
      });
      body = await (await send("GET", eventsPath(range))).json();
      expect(fetchCount()).toBe(before + 1);
      expect(body.events.map((e: { title: string }) => e.title)).toEqual([
        "チーム定例",
      ]);
      expect(await row()).toEqual({
        retryAt: null,
        rateLimitCount: 0,
        lastError: null,
      });
    });

    test("続けて断られるほど待つ時間を延ばし、Retry-After のほうが長ければ従う", async () => {
      await subscribe();
      pages.set(CALENDAR_URL, tooMany());
      await send("GET", eventsPath(range));
      expect(await waitMinutes()).toBe(30);

      await passWait();
      await send("GET", eventsPath(range));
      expect(await waitMinutes()).toBe(60);

      await passWait();
      pages.set(CALENDAR_URL, tooMany("10800"));
      await send("GET", eventsPath(range));
      expect(await waitMinutes()).toBe(180);
      expect((await row()).rateLimitCount).toBe(3);
    });

    test("時間切れなど、断られたのでなければ待たない", async () => {
      await subscribe();
      pages.set(
        CALENDAR_URL,
        new SafeFetchError("timeout", "時間内に応答がありません"),
      );
      await send("GET", eventsPath(range));
      expect(await row()).toEqual({
        retryAt: null,
        rateLimitCount: 0,
        lastError: "時間内に応答がありません",
      });
      const before = fetchCount();
      await send("GET", eventsPath(range));
      expect(fetchCount()).toBe(before + 1);
    });

    test("読めなかったことを、相手と状態コードだけログに残す（URL は残さない）", async () => {
      const work = await subscribe();
      pages.set(CALENDAR_URL, tooMany("120"));
      await send("GET", eventsPath(range));

      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]![0]);
      expect(JSON.parse(line)).toEqual({
        severity: "WARNING",
        message: "カレンダーを読み込めませんでした",
        subscriptionId: work.id,
        host: "calendar.example.com",
        reason: "http_error",
        status: 429,
        retryAfter: "120",
        retryAt: expect.any(String),
        rateLimitCount: 1,
      });
      expect(line).not.toContain("private-secret");
    });
  });

  test("期間が正しくなければ 400", async () => {
    expect(
      (await send("GET", eventsPath("from=2026-11-10&to=2026-11-01"))).status,
    ).toBe(400);
    expect(
      (await send("GET", eventsPath("from=2026-11-01&to=2027-02-01"))).status,
    ).toBe(400);
    expect((await send("GET", eventsPath("from=11/1&to=12/1"))).status).toBe(
      400,
    );
  });
});

describe("Google カレンダー連携（OAuth）", () => {
  const subPath = () =>
    `/api/widgets/${byType.calendar!.id}/calendar-subscriptions`;
  const eventsPath = (query: string) =>
    `/api/widgets/${byType.calendar!.id}/calendar-events?${query}`;
  const range = "from=2026-11-01&to=2026-12-05";

  test("GET /api/google-calendar/calendars はログイン必須で、連携状態と一覧を返す", async () => {
    expect((await app.request("/api/google-calendar/calendars")).status).toBe(
      401,
    );

    // 未連携
    let res = await send("GET", "/api/google-calendar/calendars");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "not_connected",
      calendars: [],
    });

    // スコープ不足
    googleState.token = { ok: false, status: "missing_scopes" };
    res = await send("GET", "/api/google-calendar/calendars");
    expect(await res.json()).toEqual({
      status: "missing_scopes",
      calendars: [],
    });

    // 連携済み
    googleState.token = { ok: true, accessToken: "secret-access-token" };
    googleState.calendars = [
      { id: "taro@example.com", name: "メイン", primary: true },
      {
        id: "ja.japanese#holiday@group.v.calendar.google.com",
        name: "日本の祝日",
        primary: false,
      },
    ];
    res = await send("GET", "/api/google-calendar/calendars");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "connected",
      calendars: googleState.calendars,
    });

    // Google API が 401（許可取り消し等）を返したら reauth_required にする
    googleState.listError = new GoogleCalendarApiError(
      "unauthorized",
      "連携が切れました",
      { status: 401 },
    );
    res = await send("GET", "/api/google-calendar/calendars");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "reauth_required",
      calendars: [],
    });

    // 一時的な 500 等は 422
    googleState.listError = new GoogleCalendarApiError(
      "http_error",
      "読み込めませんでした（500）",
      { status: 500 },
    );
    res = await send("GET", "/api/google-calendar/calendars");
    expect(res.status).toBe(422);
  });

  test("Google カレンダーを登録でき、重複は 409・未連携は 422", async () => {
    // 未連携は 422
    let res = await send("POST", subPath(), {
      source: "google",
      googleCalendarId: "taro@example.com",
    });
    expect(res.status).toBe(422);

    // 連携済みで登録
    googleState.token = { ok: true, accessToken: "secret-access-token" };
    googleState.entries.set("taro@example.com", {
      id: "taro@example.com",
      name: "仕事",
      primary: true,
    });
    res = await send("POST", subPath(), {
      source: "google",
      googleCalendarId: "taro@example.com",
    });
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created).toEqual({
      id: expect.any(String),
      source: "google",
      googleCalendarId: "taro@example.com",
      name: "仕事",
      color: "blue",
      visible: true,
      lastFetchedAt: expect.any(String),
      lastError: null,
    });

    const [row] = await db
      .select({
        source: calendarSubscriptions.source,
        urlEncrypted: calendarSubscriptions.urlEncrypted,
        googleCalendarId: calendarSubscriptions.googleCalendarId,
      })
      .from(calendarSubscriptions);
    expect(row).toEqual({
      source: "google",
      urlEncrypted: null,
      googleCalendarId: "taro@example.com",
    });

    // 同じ Google カレンダーの二重登録は 409
    const duplicate = await send("POST", subPath(), {
      source: "google",
      googleCalendarId: "taro@example.com",
    });
    expect(duplicate.status).toBe(409);

    // 存在しないカレンダー ID は 422
    const missing = await send("POST", subPath(), {
      source: "google",
      googleCalendarId: "unknown@example.com",
    });
    expect(missing.status).toBe(422);
  });

  test("Google 連携と iCal の予定をまとめて返し、トークン取得は1回だけ呼ぶ", async () => {
    googleState.token = { ok: true, accessToken: "secret-access-token" };
    googleState.entries.set("taro@example.com", {
      id: "taro@example.com",
      name: "メイン",
      primary: true,
    });
    googleState.entries.set("family@group.calendar.google.com", {
      id: "family@group.calendar.google.com",
      name: "家族",
      primary: false,
    });
    pages.set(CALENDAR_URL, {
      text: ics("外部iCal", [
        "UID:ical-1",
        "SUMMARY:iCalの予定",
        "DTSTART:20261106T030000Z",
        "DTEND:20261106T040000Z",
      ]),
    });

    const g1 = await (
      await send("POST", subPath(), {
        source: "google",
        googleCalendarId: "taro@example.com",
      })
    ).json();
    const g2 = await (
      await send("POST", subPath(), {
        source: "google",
        googleCalendarId: "family@group.calendar.google.com",
      })
    ).json();
    const ic = await (
      await send("POST", subPath(), { url: CALENDAR_URL })
    ).json();

    googleState.events.set("taro@example.com", [
      {
        uid: "g-1",
        title: "Google定例",
        start: "2026-11-06T01:00:00.000Z",
        end: "2026-11-06T02:00:00.000Z",
        allDay: false,
      },
    ]);
    googleState.events.set("family@group.calendar.google.com", [
      {
        uid: "g-2",
        title: "文化の日",
        start: "2026-11-03",
        end: "2026-11-04",
        allDay: true,
      },
    ]);

    vi.mocked(getGoogleCalendarAccessToken).mockClear();
    const res = await send("GET", eventsPath(range));
    expect(res.status).toBe(200);
    const body = await res.json();

    // 複数 Google カレンダーがあっても、トークン取得は1回だけ
    expect(getGoogleCalendarAccessToken).toHaveBeenCalledTimes(1);
    expect(body.events).toEqual([
      {
        id: `${g1.id}:g-1:2026-11-06T01:00:00.000Z`,
        subscriptionId: g1.id,
        title: "Google定例",
        start: "2026-11-06T01:00:00.000Z",
        end: "2026-11-06T02:00:00.000Z",
        allDay: false,
      },
      {
        id: `${g2.id}:g-2:2026-11-03`,
        subscriptionId: g2.id,
        title: "文化の日",
        start: "2026-11-03",
        end: "2026-11-04",
        allDay: true,
      },
      {
        id: `${ic.id}:ical-1:2026-11-06T03:00:00.000Z`,
        subscriptionId: ic.id,
        title: "iCalの予定",
        start: "2026-11-06T03:00:00.000Z",
        end: "2026-11-06T04:00:00.000Z",
        allDay: false,
      },
    ]);
    expect(body.googleCalendars).toEqual([
      { subscriptionId: g1.id, account: "taro@example.com" },
      { subscriptionId: g2.id, account: "taro@example.com" },
    ]);
  });

  test("許可取消や 429 のときは理由を残し、ログにトークンやカレンダー ID を出さない", async () => {
    googleState.token = { ok: true, accessToken: "secret-access-token" };
    googleState.entries.set("secret-cal@group.calendar.google.com", {
      id: "secret-cal@group.calendar.google.com",
      name: "秘密カレンダー",
      primary: false,
    });
    const created = await (
      await send("POST", subPath(), {
        source: "google",
        googleCalendarId: "secret-cal@group.calendar.google.com",
      })
    ).json();

    // 429 でバックオフに入る
    googleState.events.set(
      "secret-cal@group.calendar.google.com",
      new GoogleCalendarApiError(
        "rate_limited",
        "読み込めませんでした（429）",
        {
          status: 429,
          retryAfter: "120",
        },
      ),
    );
    const res = await send("GET", eventsPath(range));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.subscriptions[0].lastError).toBe("読み込めませんでした（429）");
    expect(body.googleCalendars).toEqual([
      { subscriptionId: created.id, account: "taro@example.com" },
    ]);

    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]![0]);
    expect(line).not.toContain("secret-access-token");
    expect(line).not.toContain("secret-cal@group.calendar.google.com");

    // 待つあいだは Google API を呼ばない
    const before = vi.mocked(fetchGoogleCalendarEvents).mock.calls.length;
    await send("GET", eventsPath(range));
    expect(vi.mocked(fetchGoogleCalendarEvents).mock.calls.length).toBe(before);

    // 待つ時間を過ぎたあとに連携切れ（reauth_required）になっていた場合
    await db
      .update(calendarSubscriptions)
      .set({ retryAt: new Date(Date.now() - 1000) });
    googleState.token = { ok: false, status: "reauth_required" };
    const afterRevoke = await (await send("GET", eventsPath(range))).json();
    expect(afterRevoke.subscriptions[0].lastError).toBe(
      "Google カレンダーの連携が切れました。編集モードでつなぎ直してください",
    );
  });
});

describe("ニュースのフィード", () => {
  const path = () => `/api/widgets/${byType.news!.id}/news-feeds`;

  test("フィードの URL なら、そのまま登録する", async () => {
    pages.set("https://news.example.com/rss", {
      text: rss("テストニュース", [
        "A",
        "https://news.example.com/a",
        "Thu, 19 Nov 2026 10:00:00 +0900",
      ]),
    });
    const res = await send("POST", path(), {
      url: "https://news.example.com/rss",
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      id: expect.any(String),
      title: "テストニュース",
      feedUrl: "https://news.example.com/rss",
      sortOrder: 0,
      visible: true,
      lastFetchedAt: expect.any(String),
      lastError: null,
    });
  });

  test("サイトの URL なら、ページの中からフィードを探す", async () => {
    pages.set("https://blog.example.com/", {
      text: '<html><head><link rel="alternate" type="application/atom+xml" href="/atom.xml"></head></html>',
    });
    pages.set("https://blog.example.com/atom.xml", {
      text: '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>ブログ</title><entry><title>はじめての記事</title><link href="https://blog.example.com/1"/></entry></feed>',
    });
    const res = await send("POST", path(), {
      url: "https://blog.example.com/",
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      title: "ブログ",
      feedUrl: "https://blog.example.com/atom.xml",
    });

    // 同じフィードは2回登録できない
    const again = await send("POST", path(), {
      url: "https://blog.example.com/atom.xml",
    });
    expect(again.status).toBe(409);
  });

  test("フィードが見つからなければ 422", async () => {
    pages.set("https://plain.example.com/", { text: "<html></html>" });
    const res = await send("POST", path(), {
      url: "https://plain.example.com/",
    });
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toBe(
      "RSS・Atom のフィードが見つかりませんでした",
    );
  });

  test("記事をフィードごとに新しい順で返し、並べ替え・削除もできる", async () => {
    pages.set("https://a.example.com/rss", {
      text: rss(
        "A",
        ["A1", "https://a.example.com/1", "Thu, 19 Nov 2026 09:00:00 +0900"],
        ["A2", "https://a.example.com/2", "Thu, 19 Nov 2026 07:00:00 +0900"],
      ),
    });
    pages.set("https://b.example.com/rss", {
      text: rss("B", [
        "B1",
        "https://b.example.com/1",
        "Thu, 19 Nov 2026 08:00:00 +0900",
      ]),
    });
    const a = await (
      await send("POST", path(), { url: "https://a.example.com/rss" })
    ).json();
    const b = await (
      await send("POST", path(), { url: "https://b.example.com/rss" })
    ).json();

    const res = await send("GET", `/api/widgets/${byType.news!.id}/news-items`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((item: { title: string }) => item.title)).toEqual([
      "A1",
      "A2",
      "B1",
    ]);
    expect(body.items[2]).toMatchObject({
      feedId: b.id,
      link: "https://b.example.com/1",
    });

    // B をいちばん上に
    const moved = await send("PATCH", `/api/news-feeds/${b.id}`, {
      sortOrder: 0,
    });
    expect((await moved.json()).sortOrder).toBe(0);
    const widget = await boardWidget("news");
    expect(widget.newsFeeds.map((f: { id: string }) => f.id)).toEqual([
      b.id,
      a.id,
    ]);

    expect((await send("DELETE", `/api/news-feeds/${a.id}`)).status).toBe(204);
    expect(await db.select().from(newsFeeds)).toHaveLength(1);
  });

  test("隠したフィードは読まず、記事も返さない", async () => {
    pages.set("https://a.example.com/rss", {
      text: rss("A", [
        "A1",
        "https://a.example.com/1",
        "Thu, 19 Nov 2026 09:00:00 +0900",
      ]),
    });
    pages.set("https://b.example.com/rss", {
      text: rss("B", [
        "B1",
        "https://b.example.com/1",
        "Thu, 19 Nov 2026 08:00:00 +0900",
      ]),
    });
    await send("POST", path(), { url: "https://a.example.com/rss" });
    const b = await (
      await send("POST", path(), { url: "https://b.example.com/rss" })
    ).json();

    const hidden = await send("PATCH", `/api/news-feeds/${b.id}`, {
      visible: false,
    });
    expect(hidden.status).toBe(200);
    expect(await hidden.json()).toMatchObject({ id: b.id, visible: false });
    const widget = await boardWidget("news");
    expect(
      widget.newsFeeds.map((f: { visible: boolean }) => f.visible),
    ).toEqual([true, false]);

    // B のページが読めなくなっても、隠しているので読みに行かない
    pages.set("https://b.example.com/rss", new Error("読まないはず"));
    const res = await send("GET", `/api/widgets/${byType.news!.id}/news-items`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.feeds.map((f: { title: string }) => f.title)).toEqual(["A"]);
    expect(body.items.map((item: { title: string }) => item.title)).toEqual([
      "A1",
    ]);

    // 表示に戻せる
    const shown = await send("PATCH", `/api/news-feeds/${b.id}`, {
      visible: true,
    });
    expect((await shown.json()).visible).toBe(true);
  });

  test("feeds を渡すと、そのフィードを読む（隠したままでも）", async () => {
    pages.set("https://a.example.com/rss", {
      text: rss("A", [
        "A1",
        "https://a.example.com/1",
        "Thu, 19 Nov 2026 09:00:00 +0900",
      ]),
    });
    pages.set("https://b.example.com/rss", {
      text: rss("B", [
        "B1",
        "https://b.example.com/1",
        "Thu, 19 Nov 2026 10:00:00 +0900",
      ]),
    });
    const a = await (
      await send("POST", path(), { url: "https://a.example.com/rss" })
    ).json();
    const b = await (
      await send("POST", path(), { url: "https://b.example.com/rss" })
    ).json();
    await send("PATCH", `/api/news-feeds/${b.id}`, { visible: false });

    const items = (query: string) =>
      send("GET", `/api/widgets/${byType.news!.id}/news-items?${query}`);
    const titles = async (query: string) =>
      (await (await items(query)).json()).items.map(
        (item: { title: string }) => item.title,
      );

    // 画面で表示に戻した直後（保存が終わる前）でも、B を読む
    expect(await titles(`feeds=${a.id},${b.id}`)).toEqual(["A1", "B1"]);
    expect(await titles(`feeds=${b.id}`)).toEqual(["B1"]);
    // ほかのウィジェットのフィードの ID は無視する
    expect(await titles(`feeds=${a.id},${crypto.randomUUID()}`)).toEqual([
      "A1",
    ]);
    // ID の形が正しくなければ 400
    expect((await items("feeds=abc")).status).toBe(400);
    expect((await items("feeds=")).status).toBe(400);
  });

  test("1つのフィードからは、新しい記事を10件まで返す", async () => {
    const items = Array.from(
      { length: 12 },
      (_, i) =>
        [
          `記事${i + 1}`,
          `https://many.example.com/${i + 1}`,
          // 記事1がいちばん古く、記事12がいちばん新しい
          `Thu, 19 Nov 2026 ${String(i + 1).padStart(2, "0")}:00:00 +0900`,
        ] as [string, string, string],
    );
    pages.set("https://many.example.com/rss", { text: rss("多い", ...items) });
    await send("POST", path(), { url: "https://many.example.com/rss" });

    const body = await (
      await send("GET", `/api/widgets/${byType.news!.id}/news-items`)
    ).json();
    expect(body.items).toHaveLength(10);
    expect(body.items[0].title).toBe("記事12");
    expect(body.items[9].title).toBe("記事3");
  });

  test("フィードの変更で、変える値がなければ 400", async () => {
    pages.set("https://a.example.com/rss", {
      text: rss("A", [
        "A1",
        "https://a.example.com/1",
        "Thu, 19 Nov 2026 09:00:00 +0900",
      ]),
    });
    const a = await (
      await send("POST", path(), { url: "https://a.example.com/rss" })
    ).json();
    expect((await send("PATCH", `/api/news-feeds/${a.id}`, {})).status).toBe(
      400,
    );
  });
});

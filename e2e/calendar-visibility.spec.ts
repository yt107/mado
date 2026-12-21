import { expect, test, type Page } from "@playwright/test";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";

import { auth } from "../src/server/auth";
import { db } from "../src/server/db";
import { calendarSubscriptions } from "../src/server/db/schema";
import type { BoardDetail } from "../src/lib/board/schema";

// カレンダーの表示・非表示の切り替え。
// 購読は DB に直接入れ、予定の読み込み（/calendar-events）はブラウザ側で受けて、
// 画面から送った購読の ID（subscriptions）に合わせて答える

async function prepareCalendar(
  page: Page,
  email: string,
  { visible = true }: { visible?: boolean } = {},
) {
  // 既存の E2E とボードを共有しない
  const testAuth = betterAuth({ ...auth.options, plugins: [testUtils()] });
  const ctx = await testAuth.$context;
  const user = await ctx.test.saveUser(
    ctx.test.createUser({ email, name: "テスト" }),
  );
  await page.context().clearCookies();
  await page
    .context()
    .addCookies(
      await ctx.test.getCookies({ userId: user.id, domain: "localhost" }),
    );
  const created = await page.request.post("/api/boards", {
    data: { templateId: "basic" },
    headers: { Origin: "http://localhost:3100" },
  });
  expect(created.status()).toBe(201);
  const board: BoardDetail = await created.json();
  const calendar = board.widgets.find((widget) => widget.type === "calendar");
  if (!calendar) throw new Error("テスト用のカレンダーがありません");
  const addSubscription = async (
    name: string,
    color: "purple" | "green",
    visible = true,
  ) => {
    const [subscription] = await db
      .insert(calendarSubscriptions)
      .values({
        widgetId: calendar.id,
        source: "google",
        googleCalendarId: `${name}-${email}`,
        name,
        color,
        visible,
      })
      .returning({ id: calendarSubscriptions.id });
    if (!subscription) throw new Error("テスト用の購読を登録できませんでした");
    return subscription.id;
  };
  const subscriptionId = await addSubscription("仕事", "purple", visible);
  return { widgetId: calendar.id, subscriptionId, addSubscription };
}

function mockCalendarEvents(subscriptionId: string, account: string) {
  const now = new Date();
  return {
    subscriptions: [
      {
        id: subscriptionId,
        source: "google",
        googleCalendarId: account,
        name: "仕事",
        color: "purple",
        visible: true,
        lastFetchedAt: now.toISOString(),
        lastError: null,
      },
    ],
    events: [
      {
        id: "meeting",
        subscriptionId,
        title: "テストの予定",
        start: now.toISOString(),
        end: new Date(now.getTime() + 3600_000).toISOString(),
        allDay: false,
      },
    ],
    googleCalendars: [{ subscriptionId, account }],
  };
}

test("カレンダーの表示・非表示を切り替える", async ({ page }) => {
  await page.route(/open-meteo\.com/, (route) => route.abort());
  const email = "cal-visible@example.com";
  const { subscriptionId } = await prepareCalendar(page, email);

  // 予定の読み込みを受けて、画面が指定した購読の分だけ答える。
  // どの ID で読みに来たかも記録する（隠したあとは読みに行かないことを確かめる）
  const full = mockCalendarEvents(subscriptionId, email);
  const requestedIds: (string[] | null)[] = [];
  await page.route("**/api/widgets/*/calendar-events?*", (route) => {
    const url = new URL(route.request().url());
    const ids = url.searchParams.get("subscriptions")?.split(",") ?? null;
    requestedIds.push(ids);
    const include = ids === null || ids.includes(subscriptionId);
    route.fulfill({
      json: include
        ? full
        : { subscriptions: [], events: [], googleCalendars: [] },
    });
  });

  // 編集モードで、カレンダーの設定を開く
  await page.goto("/edit");
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();

  // はじめは表示中。予定が見えている
  const toggle = page.getByRole("button", { name: "「仕事」を表示する" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("テストの予定").first()).toBeVisible();

  // 非表示に切り替える。保存の応答を止めておき、保存が終わる前に
  // 予定が消えること（楽観更新）を確かめる
  let releasePatch!: () => void;
  const patchGate = new Promise<void>((resolve) => {
    releasePatch = resolve;
  });
  await page.route("**/api/calendar-subscriptions/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await patchGate;
    return route.continue();
  });
  const hidden = page.waitForResponse(
    (res) =>
      res.request().method() === "PATCH" &&
      /\/api\/calendar-subscriptions\//.test(new URL(res.url()).pathname),
  );
  await toggle.click();
  // 保存はまだ終わっていないが、予定は消えている
  await expect(page.getByText("テストの予定")).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("非表示")).toBeVisible();
  releasePatch();
  expect((await hidden).ok()).toBe(true);

  // 非表示の保存が済んだので、ここからの読み込みを見る
  expect(
    requestedIds.some((ids) => ids !== null && ids.includes(subscriptionId)),
  ).toBe(true); // 隠す前は読んでいた
  requestedIds.length = 0;

  // 読み直しても非表示のまま（パネルを開き直して確かめる）。
  // 表示モードでは案内が出て、Google カレンダーを開くリンクはない
  await page.reload();
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();
  await expect(
    page.getByRole("button", { name: "「仕事」を表示する" }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("link", { name: "表示モードへ" }).click();
  await expect(page).toHaveURL(/\/$/);
  // 裏に残っている編集モードの画面にも同じ案内が出るので、先頭の1つを見る
  await expect(
    page.getByText(/表示するカレンダーがありません/).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Google カレンダーを開く/ }),
  ).toHaveCount(0);

  // 全部隠しているあいだは、予定の読み込みがいっさい走らない
  expect(requestedIds).toEqual([]);

  // 編集に戻って、表示に戻す。保存が済むと予定が戻る
  await page.mouse.move(640, 360);
  await page.getByRole("link", { name: "編集に戻る" }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();
  const toggleAgain = page.getByRole("button", { name: "「仕事」を表示する" });
  await expect(toggleAgain).toHaveAttribute("aria-pressed", "false");
  const shown = page.waitForResponse(
    (res) =>
      res.request().method() === "PATCH" &&
      /\/api\/calendar-subscriptions\//.test(new URL(res.url()).pathname),
  );
  await toggleAgain.click();
  expect((await shown).ok()).toBe(true);
  await expect(toggleAgain).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("テストの予定").first()).toBeVisible();

  // 表示モードでも予定と Google カレンダーを開くリンクが戻っている
  await page.getByRole("link", { name: "表示モードへ" }).click();
  await expect(page.getByText("テストの予定").first()).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Google カレンダーを開く/ }),
  ).toBeVisible();
});

test("表示に戻す保存が終わる前に、予定が戻る（読む購読を画面から伝える）", async ({
  page,
}) => {
  await page.route(/open-meteo\.com/, (route) => route.abort());
  const email = "cal-reshow@example.com";
  // はじめから非表示の購読を用意する
  const { subscriptionId } = await prepareCalendar(page, email, {
    visible: false,
  });

  const full = mockCalendarEvents(subscriptionId, email);
  await page.route("**/api/widgets/*/calendar-events?*", (route) => {
    const ids = new URL(route.request().url()).searchParams.get(
      "subscriptions",
    );
    route.fulfill({
      json: ids?.includes(subscriptionId)
        ? full
        : { subscriptions: [], events: [], googleCalendars: [] },
    });
  });
  // 表示に戻す保存を止めておく
  let releasePatch!: () => void;
  const patchGate = new Promise<void>((resolve) => {
    releasePatch = resolve;
  });
  await page.route("**/api/calendar-subscriptions/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await patchGate;
    return route.continue();
  });

  await page.goto("/edit");
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();
  const toggle = page.getByRole("button", { name: "「仕事」を表示する" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("テストの予定")).toHaveCount(0);

  await toggle.click();
  // 保存はまだ終わっていないが、画面は表示対象として購読の ID を送るので、予定が戻る
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("テストの予定").first()).toBeVisible();

  releasePatch();
  await expect(page.getByText("テストの予定").first()).toBeVisible();
});

test("遅れて届いた古い予定で、画面とキャッシュが上書きされない", async ({
  page,
}) => {
  await page.route(/open-meteo\.com/, (route) => route.abort());
  const email = "cal-stale@example.com";
  const { widgetId, subscriptionId, addSubscription } = await prepareCalendar(
    page,
    email,
  );
  const privateId = await addSubscription("私用", "green");

  // 予定の読み込み: 最初の1回（2件分）は応答を止めておき、あとから「古い予定」を返す。
  // 2回目以降はすぐ「新しい予定」を返す
  const eventOf = (subscription: string, title: string) => {
    const now = new Date();
    return {
      id: `${title}-${subscription}`,
      subscriptionId: subscription,
      title,
      start: now.toISOString(),
      end: new Date(now.getTime() + 3600_000).toISOString(),
      allDay: false,
    };
  };
  const answer = (ids: string[], title: string, fetchedAt: string) => ({
    subscriptions: ids.map((id) => ({
      id,
      source: "google",
      googleCalendarId: email,
      name: id === subscriptionId ? "仕事" : "私用",
      color: id === subscriptionId ? "purple" : "green",
      visible: true,
      lastFetchedAt: fetchedAt,
      lastError: null,
    })),
    events: ids.map((id) => eventOf(id, title)),
    googleCalendars: [],
  });
  const staleAt = new Date(Date.now() - 60_000).toISOString();
  const freshAt = new Date().toISOString();
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let count = 0;
  await page.route("**/api/widgets/*/calendar-events?*", async (route) => {
    count += 1;
    const current = count;
    const ids =
      new URL(route.request().url()).searchParams
        .get("subscriptions")
        ?.split(",") ?? [];
    if (current === 1) await firstGate;
    route.fulfill({
      json:
        current === 1
          ? answer(ids, "古い予定", staleAt)
          : answer(ids, "新しい予定", freshAt),
    });
  });

  // 開くと、2件分の読み込みが始まる（応答は止めてある）
  await page.goto("/edit");
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();

  // 読み込みの途中で、仕事を隠す。私用だけの読み込みが新しく始まり、先に終わる
  await page.getByRole("button", { name: "「仕事」を表示する" }).click();
  await expect(page.getByText("新しい予定").first()).toBeVisible();

  // 止めていた最初の応答（2件分の古い予定）が、いま届く
  const staleResponse = page.waitForResponse((res) => {
    const ids = new URL(res.url()).searchParams.get("subscriptions");
    return (
      res.url().includes("calendar-events") &&
      (ids ?? "").includes(subscriptionId) &&
      (ids ?? "").includes(privateId)
    );
  });
  releaseFirst();
  await staleResponse;

  // 画面も、端末に残す予定も、新しい内容のまま（古い予定で上書きされない）
  await page.waitForTimeout(300);
  await expect(page.getByText("古い予定")).toHaveCount(0);
  await expect(page.getByText("新しい予定").first()).toBeVisible();
  const cache = await page.evaluate(
    (key) => localStorage.getItem(key),
    `mado:calendar-events:${widgetId}`,
  );
  expect(cache).not.toBeNull();
  expect(cache).toContain("新しい予定");
  expect(cache).not.toContain("古い予定");
});

test("置き直しの応答が届く前の表示切替が、応答で巻き戻されない", async ({
  page,
}) => {
  await page.route(/open-meteo\.com/, (route) => route.abort());
  const email = "cal-replace@example.com";
  const { subscriptionId } = await prepareCalendar(page, email);
  const full = mockCalendarEvents(subscriptionId, email);
  await page.route("**/api/widgets/*/calendar-events?*", (route) => {
    const ids = new URL(route.request().url()).searchParams.get(
      "subscriptions",
    );
    route.fulfill({
      json: ids?.includes(subscriptionId)
        ? full
        : { subscriptions: [], events: [], googleCalendars: [] },
    });
  });

  // PC の表示先からカレンダーを外す（タブレット横には残っている）
  await page.goto("/edit");
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  const removed = page.waitForResponse(
    (res) =>
      res.request().method() === "DELETE" &&
      /\/placements\/pc$/.test(new URL(res.url()).pathname),
  );
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "外す" })
    .click();
  expect((await removed).ok()).toBe(true);

  // 置き直しの保存（POST）を止めておいて、「空いている場所に追加」を押す
  let releasePost!: () => void;
  const postGate = new Promise<void>((resolve) => {
    releasePost = resolve;
  });
  await page.route("**/api/boards/*/widgets", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await postGate;
    return route.continue();
  });
  await page
    .getByRole("button", { name: "カレンダーを空いている場所に追加" })
    .click();

  // 保存が届かないあいだに、タブレット横の表示先で非表示に切り替える
  await page.getByLabel("表示先").selectOption("tablet_landscape");
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();
  const toggle = page.getByRole("button", { name: "「仕事」を表示する" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  // 置き直しの応答（送信した時点の、表示中の中身）が届き、続けて PATCH も保存される
  const patched = page.waitForResponse(
    (res) =>
      res.request().method() === "PATCH" &&
      /\/api\/calendar-subscriptions\//.test(new URL(res.url()).pathname),
  );
  releasePost();
  expect((await patched).ok()).toBe(true);

  // 応答で画面が巻き戻らず、非表示のまま（自動保存済みでも予定は出ない）
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("テストの予定")).toHaveCount(0);

  // 読み直しても非表示のまま
  await page.reload();
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();
  await expect(
    page.getByRole("button", { name: "「仕事」を表示する" }),
  ).toHaveAttribute("aria-pressed", "false");
});

test("置き直しの応答が届いても、あいだに別の表示先で外した編集が残る", async ({
  page,
}) => {
  await page.route(/open-meteo\.com/, (route) => route.abort());
  const email = "cal-replace-placement@example.com";
  const { subscriptionId } = await prepareCalendar(page, email);
  const full = mockCalendarEvents(subscriptionId, email);
  await page.route("**/api/widgets/*/calendar-events?*", (route) => {
    const ids = new URL(route.request().url()).searchParams.get(
      "subscriptions",
    );
    route.fulfill({
      json: ids?.includes(subscriptionId)
        ? full
        : { subscriptions: [], events: [], googleCalendars: [] },
    });
  });

  // PC の表示先からカレンダーを外す（タブレット横には残っている）
  await page.goto("/edit");
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  const removedPc = page.waitForResponse(
    (res) =>
      res.request().method() === "DELETE" &&
      /\/placements\/pc$/.test(new URL(res.url()).pathname),
  );
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "外す" })
    .click();
  expect((await removedPc).ok()).toBe(true);

  // 置き直しの保存（POST）を止めておいて、「空いている場所に追加」を押す
  let releasePost!: () => void;
  const postGate = new Promise<void>((resolve) => {
    releasePost = resolve;
  });
  await page.route("**/api/boards/*/widgets", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await postGate;
    return route.continue();
  });
  await page
    .getByRole("button", { name: "カレンダーを空いている場所に追加" })
    .click();

  // 保存が届かないあいだに、タブレット横の表示先でも外す
  await page.getByLabel("表示先").selectOption("tablet_landscape");
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  const removedTablet = page.waitForResponse(
    (res) =>
      res.request().method() === "DELETE" &&
      /\/placements\/tablet_landscape$/.test(new URL(res.url()).pathname),
  );
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "外す" })
    .click();

  // 外す保存（DELETE）は置き直し（POST）のあとに並ぶ。POST の応答には、
  // 送信した時点の配置（タブレット横にもある状態）が入っている
  releasePost();
  expect((await removedTablet).ok()).toBe(true);

  // 応答で画面に復活しない（外したまま）
  await expect(page.getByRole("button", { name: /^カレンダー、/ })).toHaveCount(
    0,
  );

  // 読み直しても、タブレット横にはなく、PC には置き直した分が残る。
  // 開いたときの表示先はウィンドウの大きさで決まる（このサイズでは PC）ので、
  // タブレット横に切り替えてから確かめる
  await page.reload();
  await page.getByLabel("表示先").selectOption("tablet_landscape");
  await expect(page.getByRole("button", { name: /^カレンダー、/ })).toHaveCount(
    0,
  );
  await page.getByLabel("表示先").selectOption("pc");
  await expect(page.getByRole("button", { name: /^カレンダー、/ })).toHaveCount(
    1,
  );
});

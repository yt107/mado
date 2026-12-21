import { and, asc, eq, inArray } from "drizzle-orm";
import type * as z from "zod";

import {
  CALENDAR_COLOR_KEYS,
  CALENDAR_NAME_MAX,
  CALENDAR_SUBSCRIPTIONS_MAX,
  calendarSubscriptionSchema,
  googleCalendarStatusSchema,
  readGoogleCalendar,
  type CalendarColor,
  type CalendarEvent,
  type CalendarEventsResponse,
  type CalendarSubscription,
  type CreateCalendarSubscriptionInput,
  type GoogleCalendar,
  type GoogleCalendarStatus,
  type updateCalendarSubscriptionSchema,
} from "@/lib/widgets/calendar";

import { db } from "../db";
import { boards, calendarSubscriptions, widgets } from "../db/schema";
import { decryptText, encryptText } from "../encryption";
import { logWarning } from "../log";
import { isRateLimited, nextRetryAt } from "../net/rate-limit";
import { parsePublicUrl, SafeFetchError, safeFetch } from "../net/safe-fetch";
import {
  fetchGoogleCalendarEntry,
  fetchGoogleCalendarEvents,
  fetchGoogleCalendarList,
  GoogleCalendarApiError,
} from "../sources/google-calendar";
import { parseCalendar, readCalendarName } from "../sources/ical";
import { isFetchFailure, toWidgetError } from "./fetch-errors";
import {
  getGoogleCalendarAccessToken,
  type GoogleCalendarTokenResult,
} from "./google-calendar-auth";
import {
  fail,
  findOwnedWidget,
  lockOwnedWidget,
  ok,
  wrongType,
  type Result,
  type Tx,
} from "./widgets";

// カレンダーの購読先（iCal の URL または Google カレンダー連携）の登録と、予定の取り出し。
// iCal の URL は暗号化して保存し、画面には返さない（docs/api.md）

// iCal の大きさの上限（何年分もの予定が入った Google カレンダーでも入る大きさ）
const ICAL_MAX_BYTES = 5 * 1024 * 1024;
const ICAL_ACCEPT = "text/calendar, text/plain;q=0.8, */*;q=0.5";
const DAY_MS = 24 * 60 * 60 * 1000;

const subscriptionColumns = {
  id: calendarSubscriptions.id,
  source: calendarSubscriptions.source,
  googleCalendarId: calendarSubscriptions.googleCalendarId,
  name: calendarSubscriptions.name,
  color: calendarSubscriptions.color,
  visible: calendarSubscriptions.visible,
  lastFetchedAt: calendarSubscriptions.lastFetchedAt,
  lastError: calendarSubscriptions.lastError,
};

type SubscriptionRow = {
  id: string;
  source: "ical" | "google";
  googleCalendarId: string | null;
  name: string;
  color: string;
  visible: boolean;
  lastFetchedAt: Date | null;
  lastError: string | null;
};

function toSubscription(row: SubscriptionRow): CalendarSubscription {
  return calendarSubscriptionSchema.parse({
    ...row,
    lastFetchedAt: row.lastFetchedAt?.toISOString() ?? null,
  });
}

// まだ使っていない色を、決めた順に選ぶ（全部使っていたら、順に繰り返す）
function nextColor(used: string[]): CalendarColor {
  return (
    CALENDAR_COLOR_KEYS.find((color) => !used.includes(color)) ??
    CALENDAR_COLOR_KEYS[used.length % CALENDAR_COLOR_KEYS.length] ??
    "blue"
  );
}

function googleAuthErrorMessage(
  status: Extract<GoogleCalendarTokenResult, { ok: false }>["status"],
) {
  switch (status) {
    case "not_connected":
      return "Google カレンダーと連携していません。編集モードでつないでください";
    case "missing_scopes":
      return "Google カレンダーの許可が足りません。編集モードでつなぎ直してください";
    case "reauth_required":
      return "Google カレンダーの連携が切れました。編集モードでつなぎ直してください";
  }
}

// ログイン中の人が選べる Google カレンダーの一覧を返す
export async function listGoogleCalendars(
  userId: string,
): Promise<Result<GoogleCalendarStatus>> {
  const token = await getGoogleCalendarAccessToken(userId);
  if (!token.ok) {
    return ok(
      googleCalendarStatusSchema.parse({
        status: token.status,
        calendars: [],
      }),
    );
  }
  try {
    const calendars = await fetchGoogleCalendarList(token.accessToken);
    return ok(
      googleCalendarStatusSchema.parse({ status: "connected", calendars }),
    );
  } catch (error) {
    if (error instanceof GoogleCalendarApiError) {
      if (error.reason === "unauthorized") {
        return ok(
          googleCalendarStatusSchema.parse({
            status: "reauth_required",
            calendars: [],
          }),
        );
      }
      logWarning("Google カレンダーの一覧を読み込めませんでした", {
        userId,
        reason: error.reason,
        status: error.status,
      });
      return fail({ code: "fetch_failed", message: error.message });
    }
    throw error;
  }
}

// カレンダーを登録する（iCal の URL または Google カレンダー連携）
export async function addCalendarSubscription(
  userId: string,
  widgetId: string,
  input: CreateCalendarSubscriptionInput,
): Promise<Result<CalendarSubscription>> {
  if (input.source === "google") {
    return addGoogleCalendarSubscription(
      userId,
      widgetId,
      input.googleCalendarId,
    );
  }
  return addIcalSubscription(userId, widgetId, input.url);
}

// iCal の URL を登録する。一度読んでみて、iCal として読めたものだけを登録する
async function addIcalSubscription(
  userId: string,
  widgetId: string,
  rawUrl: string,
): Promise<Result<CalendarSubscription>> {
  const widget = await findOwnedWidget(userId, widgetId);
  if (!widget) return fail({ code: "not_found" });
  if (widget.type !== "calendar") return wrongType("calendar");

  let url: string;
  let name: string | null;
  try {
    url = parsePublicUrl(rawUrl).href;
    const res = await safeFetch(url, {
      maxBytes: ICAL_MAX_BYTES,
      accept: ICAL_ACCEPT,
    });
    name = readCalendarName(res.text);
  } catch (error) {
    if (!isFetchFailure(error)) throw error;
    return fail(toWidgetError(error));
  }
  // 暗号化は、外の URL を読んだあと（時間のかかる処理をロックの外でする）
  const encrypted = await encryptText(url);

  return db.transaction(async (tx) => {
    const locked = await lockOwnedWidget(tx, userId, widgetId);
    if (!locked) return fail({ code: "not_found" });

    const existing = await tx
      .select({ color: calendarSubscriptions.color })
      .from(calendarSubscriptions)
      .where(eq(calendarSubscriptions.widgetId, widgetId));
    if (existing.length >= CALENDAR_SUBSCRIPTIONS_MAX) {
      return fail({
        code: "too_many",
        message: `カレンダーは${CALENDAR_SUBSCRIPTIONS_MAX}個までです`,
      });
    }
    const [created] = await tx
      .insert(calendarSubscriptions)
      .values({
        widgetId,
        source: "ical",
        name: (name ?? "カレンダー").slice(0, CALENDAR_NAME_MAX),
        urlEncrypted: encrypted,
        googleCalendarId: null,
        color: nextColor(existing.map((row) => row.color)),
        lastFetchedAt: new Date(),
      })
      .returning(subscriptionColumns);
    if (!created) throw new Error("カレンダーを登録できませんでした");
    return ok(toSubscription(created));
  });
}

// Google カレンダー連携で選んだカレンダーを登録する
async function addGoogleCalendarSubscription(
  userId: string,
  widgetId: string,
  googleCalendarId: string,
): Promise<Result<CalendarSubscription>> {
  const widget = await findOwnedWidget(userId, widgetId);
  if (!widget) return fail({ code: "not_found" });
  if (widget.type !== "calendar") return wrongType("calendar");

  const token = await getGoogleCalendarAccessToken(userId);
  if (!token.ok) {
    return fail({
      code: "fetch_failed",
      message: googleAuthErrorMessage(token.status),
    });
  }

  let name: string;
  try {
    const entry = await fetchGoogleCalendarEntry(
      token.accessToken,
      googleCalendarId,
    );
    name = entry.name;
  } catch (error) {
    if (error instanceof GoogleCalendarApiError) {
      return fail({ code: "fetch_failed", message: error.message });
    }
    throw error;
  }

  return db.transaction(async (tx) => {
    const locked = await lockOwnedWidget(tx, userId, widgetId);
    if (!locked) return fail({ code: "not_found" });

    const existing = await tx
      .select({
        color: calendarSubscriptions.color,
        googleCalendarId: calendarSubscriptions.googleCalendarId,
      })
      .from(calendarSubscriptions)
      .where(eq(calendarSubscriptions.widgetId, widgetId));

    if (existing.some((row) => row.googleCalendarId === googleCalendarId)) {
      return fail({
        code: "duplicate",
        message: "このカレンダーはすでに登録されています",
      });
    }
    if (existing.length >= CALENDAR_SUBSCRIPTIONS_MAX) {
      return fail({
        code: "too_many",
        message: `カレンダーは${CALENDAR_SUBSCRIPTIONS_MAX}個までです`,
      });
    }
    const [created] = await tx
      .insert(calendarSubscriptions)
      .values({
        widgetId,
        source: "google",
        name: name.slice(0, CALENDAR_NAME_MAX),
        urlEncrypted: null,
        googleCalendarId,
        color: nextColor(existing.map((row) => row.color)),
        lastFetchedAt: new Date(),
      })
      .returning(subscriptionColumns);
    if (!created) throw new Error("カレンダーを登録できませんでした");
    return ok(toSubscription(created));
  });
}

// 自分の購読先を、ボードの行をロックしてから読む
async function lockOwnedSubscription(
  tx: Tx,
  userId: string,
  subscriptionId: string,
) {
  const [row] = await tx
    .select({ id: calendarSubscriptions.id })
    .from(calendarSubscriptions)
    .innerJoin(widgets, eq(widgets.id, calendarSubscriptions.widgetId))
    .innerJoin(boards, eq(boards.id, widgets.boardId))
    .where(
      and(
        eq(calendarSubscriptions.id, subscriptionId),
        eq(boards.userId, userId),
      ),
    )
    .for("update", { of: boards });
  return row ?? null;
}

export async function updateCalendarSubscription(
  userId: string,
  subscriptionId: string,
  patch: z.infer<typeof updateCalendarSubscriptionSchema>,
): Promise<Result<CalendarSubscription>> {
  return db.transaction(async (tx) => {
    if (!(await lockOwnedSubscription(tx, userId, subscriptionId))) {
      return fail({ code: "not_found" });
    }
    const [saved] = await tx
      .update(calendarSubscriptions)
      .set({
        ...(patch.name !== undefined && { name: patch.name }),
        ...(patch.color !== undefined && { color: patch.color }),
        ...(patch.visible !== undefined && { visible: patch.visible }),
      })
      .where(eq(calendarSubscriptions.id, subscriptionId))
      .returning(subscriptionColumns);
    if (!saved) throw new Error("カレンダーが見つかりません");
    return ok(toSubscription(saved));
  });
}

export async function deleteCalendarSubscription(
  userId: string,
  subscriptionId: string,
): Promise<Result<null>> {
  return db.transaction(async (tx) => {
    if (!(await lockOwnedSubscription(tx, userId, subscriptionId))) {
      return fail({ code: "not_found" });
    }
    await tx
      .delete(calendarSubscriptions)
      .where(eq(calendarSubscriptions.id, subscriptionId));
    return ok(null);
  });
}

// 登録したカレンダーを全部読み、from から to（端末の日付）までの予定を返す。
// 端末の時間帯がどこでも入るよう、前後に1日ずつ広げて取り出す（今日かどうかは画面で決める）。
// 予定は DB に保存しない。読めなかったカレンダーは、画面が端末に残した前回の予定を見せる（docs/er.md）。
// 「多すぎる」と断られたカレンダーは、決めた日時まで読みに行かない（../net/rate-limit.ts）
export async function getCalendarEvents(
  userId: string,
  userEmail: string,
  widgetId: string,
  from: string,
  to: string,
  subscriptionIds?: string[],
): Promise<Result<CalendarEventsResponse>> {
  const widget = await findOwnedWidget(userId, widgetId);
  if (!widget) return fail({ code: "not_found" });
  if (widget.type !== "calendar") return wrongType("calendar");

  // 非表示の購読先は読まない。subscriptionIds を渡したら、その購読先を読む
  // （ほかのウィジェットのものは無視する）。渡さなければ、表示にしている購読先を読む
  // （subscriptionIds を送らない、前のバージョンの画面のため）
  const rows = await db
    .select({
      ...subscriptionColumns,
      urlEncrypted: calendarSubscriptions.urlEncrypted,
      retryAt: calendarSubscriptions.retryAt,
      rateLimitCount: calendarSubscriptions.rateLimitCount,
    })
    .from(calendarSubscriptions)
    .where(
      and(
        eq(calendarSubscriptions.widgetId, widgetId),
        subscriptionIds
          ? inArray(calendarSubscriptions.id, subscriptionIds)
          : eq(calendarSubscriptions.visible, true),
      ),
    )
    .orderBy(asc(calendarSubscriptions.createdAt));

  const now = new Date();
  const rangeStart = new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS);
  const rangeEnd = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS);

  // Google カレンダー連携の購読先があるときだけ、トークンを1回だけ取る
  // （複数カレンダーで同時にトークン更新が走ってぶつからないようにする）
  const hasGoogle = rows.some((row) => row.source === "google");
  const googleToken: GoogleCalendarTokenResult | null = hasGoogle
    ? await getGoogleCalendarAccessToken(userId)
    : null;

  // 読めなかったカレンダーは、理由を残して、ほかのカレンダーの予定だけを返す。
  // 「多すぎる」と断られたときは、次に読みに行ってよい日時も残す
  async function markFailed(
    row: SubscriptionRow,
    lastError: string,
    google: GoogleCalendar | null = null,
    retry: { retryAt: Date; rateLimitCount: number } | null = null,
  ) {
    await db
      .update(calendarSubscriptions)
      .set({ lastError, ...retry })
      .where(eq(calendarSubscriptions.id, row.id));
    return {
      subscription: toSubscription({ ...row, lastError }),
      events: [],
      google,
    };
  }

  const results = await Promise.all(
    rows.map(async ({ urlEncrypted, retryAt, rateLimitCount, ...row }) => {
      if (row.source === "google") {
        // 予定を読めなくても、Google カレンダーはログイン中のアカウントで開ける
        const google: GoogleCalendar = {
          subscriptionId: row.id,
          account: userEmail,
        };
        if (!row.googleCalendarId) {
          return markFailed(
            row,
            "カレンダーの情報が見つかりません。登録し直してください",
            google,
          );
        }
        if (retryAt && retryAt > now) {
          const lastError = row.lastError ?? "読み込めませんでした";
          return {
            subscription: toSubscription({ ...row, lastError }),
            events: [],
            google,
          };
        }
        if (!googleToken || !googleToken.ok) {
          return markFailed(
            row,
            googleAuthErrorMessage(googleToken?.status ?? "not_connected"),
            google,
          );
        }
        try {
          const parsed = await fetchGoogleCalendarEvents(
            googleToken.accessToken,
            row.googleCalendarId,
            rangeStart,
            rangeEnd,
          );
          const status = { lastFetchedAt: new Date(), lastError: null };
          await db
            .update(calendarSubscriptions)
            .set({ ...status, retryAt: null, rateLimitCount: 0 })
            .where(eq(calendarSubscriptions.id, row.id));
          const events: CalendarEvent[] = parsed.map((event) => ({
            id: `${row.id}:${event.uid}:${event.start}`,
            subscriptionId: row.id,
            title: event.title,
            start: event.start,
            end: event.end,
            allDay: event.allDay,
          }));
          return {
            subscription: toSubscription({ ...row, ...status }),
            events,
            google,
          };
        } catch (error) {
          if (!(error instanceof GoogleCalendarApiError)) throw error;
          const retry =
            error.reason === "rate_limited"
              ? {
                  retryAt: nextRetryAt(
                    rateLimitCount + 1,
                    error.retryAfter,
                    now,
                  ),
                  rateLimitCount: rateLimitCount + 1,
                }
              : null;
          // あとで原因を調べられるよう、理由と状態コードだけログに残す（ID やトークンは残さない）
          logWarning("カレンダーを読み込めませんでした", {
            subscriptionId: row.id,
            source: "google",
            reason: error.reason,
            status: error.status,
            retryAfter: error.retryAfter,
            retryAt: retry?.retryAt.toISOString() ?? null,
            rateLimitCount: retry?.rateLimitCount ?? rateLimitCount,
          });
          return markFailed(row, error.message, google, retry);
        }
      }

      if (!urlEncrypted) {
        return markFailed(row, "URL を読めません。登録し直してください");
      }
      let url: string;
      try {
        url = await decryptText(urlEncrypted);
      } catch {
        // 鍵が変わったなどで読めないときは、登録し直してもらう
        return markFailed(row, "URL を読めません。登録し直してください");
      }
      // Google カレンダーなら、開くときのアカウントも返す（URL そのものは返さない）。
      // 予定を読めなくても、Google カレンダーは開ける
      const googleCalendar = readGoogleCalendar(url);
      const google = googleCalendar && {
        subscriptionId: row.id,
        account: googleCalendar.account,
      };
      // 断られたあとの待つあいだは、読みに行かない（前に読めなかった理由を、そのまま返す。
      // 画面は、理由があれば端末に残した前回の予定を見せるので、理由は必ず付ける）
      if (retryAt && retryAt > now) {
        const lastError = row.lastError ?? "読み込めませんでした";
        return {
          subscription: toSubscription({ ...row, lastError }),
          events: [],
          google,
        };
      }
      try {
        const res = await safeFetch(url, {
          maxBytes: ICAL_MAX_BYTES,
          accept: ICAL_ACCEPT,
        });
        const parsed = parseCalendar(res.text, rangeStart, rangeEnd);
        const status = { lastFetchedAt: new Date(), lastError: null };
        await db
          .update(calendarSubscriptions)
          .set({ ...status, retryAt: null, rateLimitCount: 0 })
          .where(eq(calendarSubscriptions.id, row.id));
        const events: CalendarEvent[] = parsed.events.map((event) => ({
          id: `${row.id}:${event.uid}:${event.start}`,
          subscriptionId: row.id,
          title: event.title,
          start: event.start,
          end: event.end,
          allDay: event.allDay,
        }));
        return {
          subscription: toSubscription({ ...row, ...status }),
          events,
          google,
        };
      } catch (error) {
        if (!isFetchFailure(error)) throw error;
        const retry = isRateLimited(error)
          ? {
              retryAt: nextRetryAt(rateLimitCount + 1, error.retryAfter, now),
              rateLimitCount: rateLimitCount + 1,
            }
          : null;
        // あとで原因を調べられるよう、相手と状態コードをログに残す（URL は残さない）
        logWarning("カレンダーを読み込めませんでした", {
          subscriptionId: row.id,
          host: new URL(url).hostname,
          reason: error instanceof SafeFetchError ? error.reason : "parse",
          status: error instanceof SafeFetchError ? error.status : null,
          retryAfter: error instanceof SafeFetchError ? error.retryAfter : null,
          retryAt: retry?.retryAt.toISOString() ?? null,
          rateLimitCount: retry?.rateLimitCount ?? rateLimitCount,
        });
        return markFailed(row, error.message, google, retry);
      }
    }),
  );

  return ok({
    subscriptions: results.map((result) => result.subscription),
    events: results.flatMap((result) => result.events),
    googleCalendars: results.flatMap((result) =>
      result.google ? [result.google] : [],
    ),
  });
}

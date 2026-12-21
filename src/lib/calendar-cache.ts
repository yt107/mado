import * as z from "zod";

import {
  calendarEventSchema,
  type CalendarEvent,
  type CalendarEventsResponse,
} from "./widgets/calendar";

// 最後に読めた予定を、この端末のブラウザ（localStorage）に残す。
// カレンダーを読めなかったとき（Google に「多すぎる」と断られたときなど）に、前回の予定を見せるため。
// 予定はサーバーの DB には保存しない（docs/er.md の「DBに持たないもの」）。
// ログアウトしたとき、退会したときに消す（プライバシーポリシーの5）

const PREFIX = "mado:calendar-events:";

const entrySchema = z.object({
  // サーバーがその予定を読めた日時（「更新に失敗・12/3 9:40 時点」に出す）
  fetchedAt: z.string(),
  events: z.array(calendarEventSchema),
});

const cacheSchema = z.record(z.string(), entrySchema);

// 購読先の ID ごとの、前回読めた予定
export type CalendarCache = z.infer<typeof cacheSchema>;

function keyOf(widgetId: string) {
  return `${PREFIX}${widgetId}`;
}

// このウィジェットの、前回読めた予定。なければ（壊れていたら消して）空
export function readCalendarCache(widgetId: string): CalendarCache {
  try {
    const raw = localStorage.getItem(keyOf(widgetId));
    if (raw === null) return {};
    const result = cacheSchema.safeParse(JSON.parse(raw));
    if (result.success) return result.data;
    localStorage.removeItem(keyOf(widgetId));
  } catch {
    // ブラウザの設定などで読み書きできない、または JSON が壊れている
  }
  return {};
}

// 残せなかったとき（ブラウザの設定、容量がいっぱいなど）は、残さずに続ける
export function saveCalendarCache(widgetId: string, cache: CalendarCache) {
  try {
    if (Object.keys(cache).length === 0) {
      localStorage.removeItem(keyOf(widgetId));
    } else {
      localStorage.setItem(keyOf(widgetId), JSON.stringify(cache));
    }
  } catch {
    // ブラウザの設定などで読み書きできない
  }
}

// すべてのカレンダーの予定を消す（ログアウト、退会）。共用の端末に残さないため、ほかのユーザーの分も消す
export function clearCalendarCaches() {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) =>
      localStorage.key(i),
    );
    for (const key of keys) {
      if (key?.startsWith(PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // ブラウザの設定などで読み書きできない
  }
}

// サーバーの答えで、端末に残す予定を新しくする。
// 読めたカレンダーは、その予定に入れ替える。読めなかったカレンダーは、前回の予定をそのまま残す。
// subscriptionIds は、いま登録しているカレンダー。隠しているカレンダーは答えに入らないが、
// 登録は残っているので前回の予定を残す。登録をやめたカレンダーの分は消す
export function updateCalendarCache(
  cache: CalendarCache,
  response: CalendarEventsResponse,
  subscriptionIds: string[],
): CalendarCache {
  const next: CalendarCache = {};
  for (const id of subscriptionIds) {
    const subscription = response.subscriptions.find((s) => s.id === id);
    const previous = cache[id];
    if (
      subscription &&
      subscription.lastError === null &&
      subscription.lastFetchedAt
    ) {
      next[id] = {
        fetchedAt: subscription.lastFetchedAt,
        events: response.events.filter((event) => event.subscriptionId === id),
      };
    } else if (previous) {
      next[id] = previous;
    }
  }
  return next;
}

export type CalendarDisplay = {
  events: CalendarEvent[];
  // 前回の予定を見せているカレンダーのうち、いちばん古い「読めた日時」（なければ null）
  staleAt: string | null;
  // 読めず、端末にも予定が残っていないカレンダーがある
  missing: boolean;
};

// 画面に出す予定。読めたカレンダーはサーバーの予定を、読めなかったカレンダーは端末に残した前回の予定を使う。
// response が null（まだ読んでいない、または API に届かなかった）のときも、端末の予定を出す。
// failed は、API に届かなかったとき true（そのときの端末の予定は、前回の予定として示す）
export function calendarDisplay(
  response: CalendarEventsResponse | null,
  cache: CalendarCache,
  subscriptionIds: string[],
  failed: boolean,
): CalendarDisplay {
  const events: CalendarEvent[] = [];
  const staleTimes: string[] = [];
  let missing = false;
  for (const id of subscriptionIds) {
    const status = response?.subscriptions.find((s) => s.id === id);
    if (response && status?.lastError === null) {
      events.push(
        ...response.events.filter((event) => event.subscriptionId === id),
      );
      continue;
    }
    // 読み終わった応答にない購読は、サーバーで非表示（または削除）になっている。
    // 表示モードでは読む購読を明示しないので、応答にないことはサーバーの最新の状態。
    // 端末に残った前回の予定で補うと、非表示にしたはずの予定が出てしまう
    if (response && !status) continue;
    const cached = cache[id];
    const notRead = status ? status.lastError !== null : failed;
    if (cached) {
      events.push(...cached.events);
      if (notRead) staleTimes.push(cached.fetchedAt);
    } else if (notRead) {
      missing = true;
    }
  }
  const staleAt =
    staleTimes.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  return { events, staleAt, missing };
}

// この画面で消した購読（ウィジェットごと）。消した購読は登録し直しても別の ID になるので、
// 覚えておいて、消す前に始まった古い読み込みが予定を書き戻さないようにする。
// 画面を開き直すと消えるが、書き戻しは同じ画面の途中の読み込みからしか起きない
const removedSubscriptions = new Map<string, Set<string>>();

/**
 * 購読をひとつ消したとき、その予定をキャッシュから除く。
 * ぜんぶ非表示にしてから消すと予定の読み直しが走らないため、
 * 成功したタイミングで明示的に除く必要がある
 */
export function removeFromCalendarCache(
  widgetId: string,
  subscriptionId: string,
): void {
  if (typeof window === "undefined") return;
  const removed = removedSubscriptions.get(widgetId) ?? new Set<string>();
  removed.add(subscriptionId);
  removedSubscriptions.set(widgetId, removed);
  const cache = readCalendarCache(widgetId);
  if (!(subscriptionId in cache)) return;
  const next = { ...cache };
  delete next[subscriptionId];
  saveCalendarCache(widgetId, next);
}

/** この画面で消した購読。予定のキャッシュを書く前に除く（古い読み込みの書き戻しを防ぐ） */
export function removedSubscriptionIds(widgetId: string): ReadonlySet<string> {
  return removedSubscriptions.get(widgetId) ?? new Set();
}

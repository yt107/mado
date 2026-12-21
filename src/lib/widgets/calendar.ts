import * as z from "zod";

import { localDateString } from "./countdown";
import { refreshMinutesSchema } from "./refresh";

// カレンダーの設定（widgets.settings）、購読先と予定の形、月表示の計算。
// 予定は iCal をサーバーが読んで返す。今日・明日の判断は、端末の時刻で行う

export const CALENDAR_SUBSCRIPTIONS_MAX = 10;
export const CALENDAR_NAME_MAX = 50;
// 一度に取り出せる期間（月表示の6週間が入る長さ）
export const CALENDAR_RANGE_MAX_DAYS = 62;

// カレンダーの読み方（iCal の URL／Google カレンダーの OAuth 連携）
export const CALENDAR_SOURCES = ["ical", "google"] as const;
export type CalendarSource = (typeof CALENDAR_SOURCES)[number];

// Google カレンダーを OAuth で読むときに求める許可（どちらも読むだけ。いちばん狭いもの）
export const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
] as const;

export const GOOGLE_CALENDAR_ID_MAX = 512;

// 予定の色（購読先ごと）。登録した順に、まだ使っていない色を選ぶ
export const CALENDAR_COLORS = {
  blue: "#5b8def",
  green: "#3fb76f",
  red: "#e5534b",
  purple: "#a371f7",
  orange: "#ee9a3a",
  teal: "#2bb3a8",
  pink: "#e86fa8",
  yellow: "#d4b22c",
} as const;

export type CalendarColor = keyof typeof CALENDAR_COLORS;

export const CALENDAR_COLOR_LABELS: Record<CalendarColor, string> = {
  blue: "青",
  green: "緑",
  red: "赤",
  purple: "紫",
  orange: "オレンジ",
  teal: "青緑",
  pink: "ピンク",
  yellow: "黄",
};

export const CALENDAR_COLOR_KEYS = Object.keys(
  CALENDAR_COLORS,
) as CalendarColor[];

export const calendarSettingsSchema = z.object({
  // 表示する内容
  showMonth: z.boolean().default(true),
  showToday: z.boolean().default(true),
  showTomorrow: z.boolean().default(true),
  showUpcoming: z.boolean().default(true),
  weekStart: z.enum(["sunday", "monday"]).default("sunday"),
  refreshMinutes: refreshMinutesSchema(30),
});

export type CalendarSettings = z.infer<typeof calendarSettingsSchema>;

export function readCalendarSettings(settings: unknown): CalendarSettings {
  const result = calendarSettingsSchema.safeParse(settings);
  return result.success ? result.data : calendarSettingsSchema.parse({});
}

// 購読先（iCal の URL は返さない。docs/api.md）
export const calendarSubscriptionSchema = z.object({
  id: z.string(),
  source: z.enum(CALENDAR_SOURCES),
  googleCalendarId: z.string().nullable(),
  name: z.string(),
  color: z.enum(CALENDAR_COLOR_KEYS),
  visible: z.boolean(),
  lastFetchedAt: z.string().nullable(),
  lastError: z.string().nullable(),
});

export type CalendarSubscription = z.infer<typeof calendarSubscriptionSchema>;

// Google カレンダー連携の一覧に出す1件（GET /api/google-calendar/calendars）
export const googleCalendarListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  primary: z.boolean(),
});

export type GoogleCalendarListItem = z.infer<
  typeof googleCalendarListItemSchema
>;

// Google カレンダー連携の状態と、選べるカレンダーの一覧
export const googleCalendarStatusSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("not_connected"),
    calendars: z.array(googleCalendarListItemSchema),
  }),
  z.object({
    status: z.literal("missing_scopes"),
    calendars: z.array(googleCalendarListItemSchema),
  }),
  z.object({
    status: z.literal("reauth_required"),
    calendars: z.array(googleCalendarListItemSchema),
  }),
  z.object({
    status: z.literal("connected"),
    calendars: z.array(googleCalendarListItemSchema),
  }),
]);

export type GoogleCalendarStatus = z.infer<typeof googleCalendarStatusSchema>;

// Google カレンダー連携の直後に、表示するカレンダーを選ぶダイアログを出すか
// （Google 連携の購読がまだ 0 件で、登録できる枠が残っているとき）
export function shouldOfferGoogleCalendarPicker(
  subscriptions: Pick<CalendarSubscription, "source">[],
): boolean {
  return (
    subscriptions.length < CALENDAR_SUBSCRIPTIONS_MAX &&
    !subscriptions.some((subscription) => subscription.source === "google")
  );
}

// まだ登録していない Google カレンダー（連携できていなければ空）
export function googleCalendarCandidates(
  status: GoogleCalendarStatus,
  subscriptions: Pick<CalendarSubscription, "source" | "googleCalendarId">[],
): GoogleCalendarListItem[] {
  if (status.status !== "connected") return [];
  const registered = new Set(
    subscriptions
      .filter(
        (subscription) =>
          subscription.source === "google" &&
          subscription.googleCalendarId !== null,
      )
      .map((subscription) => subscription.googleCalendarId),
  );
  return status.calendars.filter((calendar) => !registered.has(calendar.id));
}

// 最初にチェックを入れておくカレンダー（メインのカレンダー。残りの枠まで）
export function initialGoogleCalendarSelection(
  candidates: GoogleCalendarListItem[],
  remaining: number,
): string[] {
  return candidates
    .filter((calendar) => calendar.primary)
    .slice(0, Math.max(0, remaining))
    .map((calendar) => calendar.id);
}

export const calendarEventSchema = z.object({
  id: z.string(),
  subscriptionId: z.string(),
  title: z.string(),
  // 時刻のある予定は ISO 8601（UTC）。終日の予定は "YYYY-MM-DD"（end はその次の日）
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
});

export type CalendarEvent = z.infer<typeof calendarEventSchema>;

// Google カレンダーの購読先。表示モードで押したときに、Google カレンダーを開くために使う。
// account は、開くときに選ぶ Google アカウント（分からなければ null）
export const googleCalendarSchema = z.object({
  subscriptionId: z.string(),
  account: z.string().nullable(),
});

export type GoogleCalendar = z.infer<typeof googleCalendarSchema>;

export const calendarEventsResponseSchema = z.object({
  subscriptions: z.array(calendarSubscriptionSchema),
  events: z.array(calendarEventSchema),
  googleCalendars: z.array(googleCalendarSchema),
});

export type CalendarEventsResponse = z.infer<
  typeof calendarEventsResponseSchema
>;

// 今ある購読先の予定だけを残す。購読先を消した直後の読み直しは、消す前の予定を返すことがある
// （削除の保存より先にサーバーに届いたとき）ので、ボードの購読先で絞る
export function eventsOfSubscriptions(
  events: CalendarEvent[],
  subscriptions: Pick<CalendarSubscription, "id">[],
): CalendarEvent[] {
  const ids = new Set(subscriptions.map((subscription) => subscription.id));
  return events.filter((event) => ids.has(event.subscriptionId));
}

const GOOGLE_CALENDAR_APP_URL = "https://calendar.google.com/calendar/r";

// iCal の URL が Google カレンダーのものなら、開くときに選ぶアカウントを返す。Google のものでなければ null。
// URL の形は https://calendar.google.com/calendar/ical/<カレンダーの ID>/private-<鍵>/basic.ics。
// メインのカレンダーの ID は、アカウントのメールアドレス。ほかのカレンダー（…@group.calendar.google.com）や
// 祝日のカレンダーの ID からは、アカウントが分からない
export function readGoogleCalendar(
  icalUrl: string,
): { account: string | null } | null {
  let url: URL;
  try {
    url = new URL(icalUrl);
  } catch {
    return null;
  }
  const isGoogle =
    url.protocol === "https:" &&
    (url.hostname === "calendar.google.com" ||
      url.hostname === "www.google.com");
  const encodedId = /^\/calendar\/ical\/([^/]+)\//.exec(url.pathname)?.[1];
  if (!isGoogle || !encodedId) return null;
  let id: string;
  try {
    id = decodeURIComponent(encodedId);
  } catch {
    return { account: null };
  }
  const isAccount =
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(id) &&
    !id.toLowerCase().endsWith("calendar.google.com");
  return { account: isAccount ? id : null };
}

// 表示モードで押したときに開く Google カレンダーの URL。ボードにある購読先に Google のものがなければ null。
// アカウントが分かれば authuser で選ぶ（ブラウザで複数の Google アカウントにログインしていても、そのアカウントで開く）
export function googleCalendarOpenUrl(
  googleCalendars: GoogleCalendar[],
  subscriptions: Pick<CalendarSubscription, "id">[],
): string | null {
  // 消した直後の購読先は使わない（予定と同じく、ボードの購読先で絞る）
  const ids = new Set(subscriptions.map((subscription) => subscription.id));
  const current = googleCalendars.filter((calendar) =>
    ids.has(calendar.subscriptionId),
  );
  if (current.length === 0) return null;
  const account = current.find((calendar) => calendar.account)?.account;
  return account
    ? `${GOOGLE_CALENDAR_APP_URL}?authuser=${encodeURIComponent(account)}`
    : GOOGLE_CALENDAR_APP_URL;
}

const urlInput = z
  .string({ error: "URL を入力してください" })
  .trim()
  .min(1, "URL を入力してください")
  .max(2048, "URL が長すぎます");

const googleCalendarIdInput = z
  .string({ error: "カレンダーを選んでください" })
  .trim()
  .min(1, "カレンダーを選んでください")
  .max(GOOGLE_CALENDAR_ID_MAX, "カレンダーの ID が長すぎます");

// 購読先の登録。iCal の URL（source 省略も受け付ける）または Google カレンダーの ID
export const createCalendarSubscriptionSchema = z.union([
  z.object({
    source: z.literal("google"),
    googleCalendarId: googleCalendarIdInput,
  }),
  z.object({
    source: z.literal("ical").optional(),
    url: urlInput,
  }),
]);

export type CreateCalendarSubscriptionInput = z.infer<
  typeof createCalendarSubscriptionSchema
>;

export const calendarNameSchema = z
  .string({ error: "名前を入力してください" })
  .trim()
  .min(1, "名前を入力してください")
  .max(CALENDAR_NAME_MAX, `名前は${CALENDAR_NAME_MAX}文字までにしてください`);

export const updateCalendarSubscriptionSchema = z
  .object({
    name: calendarNameSchema.optional(),
    color: z
      .enum(CALENDAR_COLOR_KEYS, { error: "色が正しくありません" })
      .optional(),
    visible: z
      .boolean({ error: "表示の切り替えが正しくありません" })
      .optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.color !== undefined ||
      value.visible !== undefined,
    { error: "変える値がありません" },
  );

const isoDate = z.iso.date("日付の形が正しくありません");

const DAY_MS = 24 * 60 * 60 * 1000;

function dayNumber(date: string) {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

// 予定を取り出す期間（from から to まで。どちらも端末の日付で、to の日も含む）
export const calendarEventsQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    // 読む購読先を画面から伝える（表示・非表示の保存が終わる前に読み直しても、予定が欠けないように）。
    // 省略したら、表示にしている購読先を読む
    subscriptions: z
      .string()
      .transform((value) => value.split(","))
      .pipe(
        z
          .array(z.uuid("カレンダーの ID が正しくありません"))
          .min(1, "カレンダーを選んでください")
          .max(
            CALENDAR_SUBSCRIPTIONS_MAX,
            `カレンダーは${CALENDAR_SUBSCRIPTIONS_MAX}個までです`,
          ),
      )
      .optional(),
  })
  .refine((value) => value.from <= value.to, {
    error: "期間が正しくありません",
  })
  .refine(
    (value) =>
      dayNumber(value.to) - dayNumber(value.from) < CALENDAR_RANGE_MAX_DAYS,
    { error: `期間は${CALENDAR_RANGE_MAX_DAYS}日までにしてください` },
  );

// ---- ここから下は画面で使う計算（端末の時刻で考える） ----

function shiftDate(date: string, days: number) {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  return localDateString(new Date(y, m - 1, d + days));
}

export type MonthCell = {
  date: string;
  day: number;
  inMonth: boolean;
  // 0 が日曜日、6 が土曜日
  weekday: number;
};

// 月表示のマス（前後の月の日も入れて、週ごとに並べる）
export function monthGrid(
  year: number,
  monthIndex: number,
  weekStart: CalendarSettings["weekStart"],
): MonthCell[] {
  const first = new Date(year, monthIndex, 1);
  const startOffset =
    (first.getDay() - (weekStart === "monday" ? 1 : 0) + 7) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const weeks = Math.ceil((startOffset + daysInMonth) / 7);
  return Array.from({ length: weeks * 7 }, (_, index) => {
    const date = new Date(year, monthIndex, 1 - startOffset + index);
    return {
      date: localDateString(date),
      day: date.getDate(),
      inMonth: date.getMonth() === monthIndex,
      weekday: date.getDay(),
    };
  });
}

// 曜日の見出し（週の始まりに合わせて並べる）
export function weekdayLabels(weekStart: CalendarSettings["weekStart"]) {
  const labels = ["日", "月", "火", "水", "木", "金", "土"];
  return weekStart === "monday" ? [...labels.slice(1), labels[0]!] : labels;
}

// 「これからの予定」のために、少なくとも先まで読む日数。
// 月の終わりの日でも、期間が CALENDAR_RANGE_MAX_DAYS を超えない長さ（月の初めからの分が最大で37日ある）
const UPCOMING_DAYS = 14;

// 予定を取り出す期間：今月の月表示のマス全部と、2週間先まで
export function calendarRange(
  now: Date,
  weekStart: CalendarSettings["weekStart"],
) {
  const today = localDateString(now);
  const cells = monthGrid(now.getFullYear(), now.getMonth(), weekStart);
  const upcoming = shiftDate(today, UPCOMING_DAYS);
  const last = cells.at(-1)?.date ?? upcoming;
  return {
    from: cells[0]?.date ?? today,
    to: last > upcoming ? last : upcoming,
  };
}

function localDayBounds(date: string) {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  return {
    start: new Date(y, m - 1, d).getTime(),
    end: new Date(y, m - 1, d + 1).getTime(),
  };
}

// その日（端末の日付）にかかる予定。終日の予定を先に、ほかは始まりの早い順
export function eventsOn(events: CalendarEvent[], date: string) {
  const { start, end } = localDayBounds(date);
  return events
    .filter((event) => {
      if (event.allDay) {
        return event.start <= date && date < event.end;
      }
      const from = new Date(event.start).getTime();
      const to = Math.max(new Date(event.end).getTime(), from + 1);
      return from < end && to > start;
    })
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.start.localeCompare(b.start);
    });
}

// 予定と、それを出す日（端末の日付）
export type ListedEvent = { event: CalendarEvent; date: string };

// 予定が始まる日（端末の日付）
function startDateOf(event: CalendarEvent) {
  return event.allDay ? event.start : localDateString(new Date(event.start));
}

// 「これからの予定」：from の日から後に始まる予定を、早い順に並べる。
// from は、今日・明日の一覧を出す次の日（ふつうはあさって。明日を出さないときは明日）。
// それより前から続いている予定は、今日・明日のほうに出るので入れない
export function upcomingEvents(
  events: CalendarEvent[],
  from: string,
): ListedEvent[] {
  return events
    .map((event) => ({ event, date: startDateOf(event) }))
    .filter(({ date }) => date >= from)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
      return a.event.start.localeCompare(b.event.start);
    });
}

const pad = (value: number) => String(value).padStart(2, "0");

function timeLabel(date: Date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// 予定の時刻の表し方（「10:00 – 11:00」「終日」。前の日から続く予定は「〜 11:00」）
export function eventTimeLabel(event: CalendarEvent, date: string) {
  if (event.allDay) return "終日";
  const { start, end } = localDayBounds(date);
  const from = new Date(event.start);
  const to = new Date(event.end);
  const startsToday = from.getTime() >= start;
  const endsToday = to.getTime() <= end;
  if (startsToday && endsToday) {
    return from.getTime() === to.getTime()
      ? timeLabel(from)
      : `${timeLabel(from)} – ${timeLabel(to)}`;
  }
  if (startsToday) return `${timeLabel(from)} –`;
  if (endsToday) return `– ${timeLabel(to)}`;
  return "終日";
}

// 狭いところで使う、短い時刻（始まりだけの「10:00」「終日」。前の日から続く予定は「– 11:00」）
export function eventShortTimeLabel(event: CalendarEvent, date: string) {
  const label = eventTimeLabel(event, date);
  return label.startsWith("–") ? label : (label.split(" –")[0] ?? label);
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function dateParts(date: string) {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  return { m, d, weekday: WEEKDAYS[new Date(y, m - 1, d).getDay()] };
}

// 「11月6日(金)」
export function dayLabel(date: string) {
  const { m, d, weekday } = dateParts(date);
  return `${m}月${d}日(${weekday})`;
}

// 狭いところで使う「11/6(金)」
export function shortDayLabel(date: string) {
  const { m, d, weekday } = dateParts(date);
  return `${m}/${d}(${weekday})`;
}

export function tomorrowOf(date: string) {
  return shiftDate(date, 1);
}

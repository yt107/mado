import * as z from "zod";

import {
  CALENDAR_NAME_MAX,
  type GoogleCalendarListItem,
} from "@/lib/widgets/calendar";

// Google Calendar API（v3）から、カレンダーの一覧と予定を取得する。
// Node.js 専用の機能は使わず、標準の fetch だけで書く（Cloudflare Workers でも動くように）

const CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";
const GOOGLE_API_TIMEOUT_MS = 10_000;
const CALENDAR_LIST_PAGE_SIZE = 100;
const CALENDAR_LIST_MAX_PAGES = 3;
const EVENTS_PAGE_SIZE = 250;
const EVENTS_MAX_PAGES = 3;
// 1つのカレンダーから返す予定の上限（ical.ts と合わせる）
const MAX_EVENTS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

export type GoogleCalendarApiErrorReason =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "http_error"
  | "timeout"
  | "network"
  | "parse";

export class GoogleCalendarApiError extends Error {
  readonly status: number | null;
  readonly retryAfter: string | null;

  constructor(
    readonly reason: GoogleCalendarApiErrorReason,
    message: string,
    options?: { status?: number | null; retryAfter?: string | null },
  ) {
    super(message);
    this.name = "GoogleCalendarApiError";
    this.status = options?.status ?? null;
    this.retryAfter = options?.retryAfter ?? null;
  }
}

export type GoogleCalendarParsedEvent = {
  uid: string;
  title: string;
  // 時刻のある予定は ISO 8601（UTC）、終日の予定は "YYYY-MM-DD"（end はその次の日）
  start: string;
  end: string;
  allDay: boolean;
};

const googleErrorBodySchema = z.object({
  error: z
    .object({
      errors: z.array(z.object({ reason: z.string().optional() })).optional(),
      details: z.array(z.object({ reason: z.string().optional() })).optional(),
    })
    .optional(),
});

const calendarListEntrySchema = z.object({
  id: z.string().min(1),
  summary: z.string().optional(),
  summaryOverride: z.string().optional(),
  primary: z.boolean().optional(),
});

const calendarListResponseSchema = z.object({
  items: z.array(calendarListEntrySchema).default([]),
  nextPageToken: z.string().optional(),
});

const googleEventItemSchema = z.object({
  id: z.string().optional(),
  iCalUID: z.string().optional(),
  summary: z.string().optional(),
  status: z.string().optional(),
  start: z
    .object({
      date: z.string().optional(),
      dateTime: z.string().optional(),
    })
    .optional(),
  end: z
    .object({
      date: z.string().optional(),
      dateTime: z.string().optional(),
    })
    .optional(),
});

const eventsResponseSchema = z.object({
  items: z.array(googleEventItemSchema).default([]),
  nextPageToken: z.string().optional(),
});

const RATE_LIMIT_REASONS = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
]);

const SCOPE_ERROR_REASONS = new Set([
  "insufficientPermissions",
  "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
]);

function extractErrorReasons(body: unknown): string[] {
  const parsed = googleErrorBodySchema.safeParse(body);
  if (!parsed.success || !parsed.data.error) return [];
  const reasons: string[] = [];
  for (const item of parsed.data.error.errors ?? []) {
    if (item.reason) reasons.push(item.reason);
  }
  for (const item of parsed.data.error.details ?? []) {
    if (item.reason) reasons.push(item.reason);
  }
  return reasons;
}

function toApiError(
  status: number,
  body: unknown,
  retryAfter: string | null,
): GoogleCalendarApiError {
  const reasons = extractErrorReasons(body);
  if (status === 401) {
    return new GoogleCalendarApiError(
      "unauthorized",
      "Google カレンダーの連携が切れました。編集モードでつなぎ直してください",
      { status },
    );
  }
  if (status === 403) {
    if (reasons.some((r) => RATE_LIMIT_REASONS.has(r))) {
      return new GoogleCalendarApiError(
        "rate_limited",
        "読み込めませんでした（429）",
        { status: 429, retryAfter },
      );
    }
    if (reasons.some((r) => SCOPE_ERROR_REASONS.has(r))) {
      return new GoogleCalendarApiError(
        "unauthorized",
        "Google カレンダーの許可が足りません。編集モードでつなぎ直してください",
        { status },
      );
    }
    return new GoogleCalendarApiError(
      "forbidden",
      "このカレンダーを読む権限がありません",
      { status },
    );
  }
  if (status === 404) {
    return new GoogleCalendarApiError(
      "not_found",
      "カレンダーが見つかりません",
      {
        status,
      },
    );
  }
  if (status === 429 || status === 503) {
    return new GoogleCalendarApiError(
      "rate_limited",
      `読み込めませんでした（${status}）`,
      { status, retryAfter },
    );
  }
  return new GoogleCalendarApiError(
    "http_error",
    `読み込めませんでした（${status}）`,
    { status },
  );
}

function toCalendarListItem(
  entry: z.infer<typeof calendarListEntrySchema>,
): GoogleCalendarListItem {
  const rawName =
    entry.summaryOverride?.trim() || entry.summary?.trim() || "カレンダー";
  return {
    id: entry.id,
    name: rawName.slice(0, CALENDAR_NAME_MAX),
    primary: Boolean(entry.primary),
  };
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setTime(value.getTime() + days * DAY_MS);
  return value.toISOString().slice(0, 10);
}

function isIsoDate(value: string | undefined): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function parseGoogleCalendarList(json: unknown): {
  items: GoogleCalendarListItem[];
  nextPageToken: string | null;
} {
  const parsed = calendarListResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new GoogleCalendarApiError(
      "parse",
      "Google カレンダーの一覧を読み込めませんでした",
    );
  }
  return {
    items: parsed.data.items.map(toCalendarListItem),
    nextPageToken: parsed.data.nextPageToken ?? null,
  };
}

export function parseGoogleCalendarEntry(
  json: unknown,
): GoogleCalendarListItem {
  const parsed = calendarListEntrySchema.safeParse(json);
  if (!parsed.success) {
    throw new GoogleCalendarApiError(
      "parse",
      "Google カレンダーの情報を読み込めませんでした",
    );
  }
  return toCalendarListItem(parsed.data);
}

export function parseGoogleCalendarEvents(json: unknown): {
  events: GoogleCalendarParsedEvent[];
  nextPageToken: string | null;
} {
  const parsed = eventsResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new GoogleCalendarApiError(
      "parse",
      "Google カレンダーの予定を読み込めませんでした",
    );
  }
  const events: GoogleCalendarParsedEvent[] = [];
  for (const item of parsed.data.items) {
    if (item.status?.toLowerCase() === "cancelled") continue;
    const title = item.summary?.trim() || "（タイトルなし）";

    if (isIsoDate(item.start?.date)) {
      const start = item.start.date;
      const rawEnd = isIsoDate(item.end?.date) ? item.end.date : null;
      const end = rawEnd && rawEnd > start ? rawEnd : addDays(start, 1);
      const uid = item.id || item.iCalUID || `${title}:${start}`;
      events.push({ uid, title, start, end, allDay: true });
      continue;
    }

    if (item.start?.dateTime) {
      const from = new Date(item.start.dateTime);
      if (Number.isNaN(from.getTime())) continue;
      const toRaw = item.end?.dateTime ? new Date(item.end.dateTime) : from;
      const to =
        Number.isNaN(toRaw.getTime()) || toRaw.getTime() < from.getTime()
          ? from
          : toRaw;
      const start = from.toISOString();
      const end = to.toISOString();
      const uid = item.id || item.iCalUID || `${title}:${start}`;
      events.push({ uid, title, start, end, allDay: false });
    }
  }
  return {
    events,
    nextPageToken: parsed.data.nextPageToken ?? null,
  };
}

async function callGoogleCalendarApi(
  url: URL,
  accessToken: string,
): Promise<unknown> {
  const signal = AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
  } catch {
    if (signal.aborted) {
      throw new GoogleCalendarApiError("timeout", "時間内に応答がありません");
    }
    throw new GoogleCalendarApiError("network", "読み込めませんでした");
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    throw toApiError(res.status, body, res.headers.get("retry-after"));
  }
  return body;
}

// ログイン中の人が読める Google カレンダーの一覧。メインのカレンダーをいちばん上に並べる
export async function fetchGoogleCalendarList(
  accessToken: string,
): Promise<GoogleCalendarListItem[]> {
  const items: GoogleCalendarListItem[] = [];
  let pageToken: string | null = null;

  for (let page = 0; page < CALENDAR_LIST_MAX_PAGES; page++) {
    const url = new URL(`${CALENDAR_API_BASE}/users/me/calendarList`);
    url.searchParams.set("minAccessRole", "reader");
    url.searchParams.set("maxResults", String(CALENDAR_LIST_PAGE_SIZE));
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }
    const json = await callGoogleCalendarApi(url, accessToken);
    const parsed = parseGoogleCalendarList(json);
    items.push(...parsed.items);
    if (!parsed.nextPageToken) break;
    pageToken = parsed.nextPageToken;
  }

  // メインのカレンダーを先頭に置く（ほかは Google の並びのまま）
  return items.toSorted((a, b) => Number(b.primary) - Number(a.primary));
}

// 選んだ1つの Google カレンダーが読めるかを確かめ、名前を取る（登録するときに使う）
export async function fetchGoogleCalendarEntry(
  accessToken: string,
  calendarId: string,
): Promise<GoogleCalendarListItem> {
  const url = new URL(
    `${CALENDAR_API_BASE}/users/me/calendarList/${encodeURIComponent(calendarId)}`,
  );
  const json = await callGoogleCalendarApi(url, accessToken);
  return parseGoogleCalendarEntry(json);
}

// 指定した期間の予定を取得する（繰り返しの予定は1回ずつに展開して受け取る）
export async function fetchGoogleCalendarEvents(
  accessToken: string,
  calendarId: string,
  rangeStart: Date,
  rangeEnd: Date,
): Promise<GoogleCalendarParsedEvent[]> {
  const events: GoogleCalendarParsedEvent[] = [];
  let pageToken: string | null = null;

  for (
    let page = 0;
    page < EVENTS_MAX_PAGES && events.length < MAX_EVENTS;
    page++
  ) {
    const url = new URL(
      `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`,
    );
    url.searchParams.set("timeMin", rangeStart.toISOString());
    url.searchParams.set("timeMax", rangeEnd.toISOString());
    url.searchParams.set("singleEvents", "true");
    url.searchParams.set("orderBy", "startTime");
    url.searchParams.set("maxResults", String(EVENTS_PAGE_SIZE));
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }
    const json = await callGoogleCalendarApi(url, accessToken);
    const parsed = parseGoogleCalendarEvents(json);
    events.push(...parsed.events);
    if (!parsed.nextPageToken) break;
    pageToken = parsed.nextPageToken;
  }

  return events
    .toSorted((a, b) => a.start.localeCompare(b.start))
    .slice(0, MAX_EVENTS);
}

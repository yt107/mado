import { describe, expect, test } from "vitest";

import { GOOGLE_CALENDAR_SCOPES } from "@/lib/widgets/calendar";
import { classifyGoogleCalendarScopes } from "@/server/services/google-calendar-auth";
import {
  GoogleCalendarApiError,
  parseGoogleCalendarEntry,
  parseGoogleCalendarEvents,
  parseGoogleCalendarList,
} from "@/server/sources/google-calendar";

describe("classifyGoogleCalendarScopes", () => {
  test("未設定や基本ログインのみなら not_connected", () => {
    expect(classifyGoogleCalendarScopes(null)).toBe("not_connected");
    expect(classifyGoogleCalendarScopes("")).toBe("not_connected");
    expect(classifyGoogleCalendarScopes("openid email profile")).toBe(
      "not_connected",
    );
  });

  test("2つのスコープが両方あれば ok（スペース・カンマ区切りの両方に対応）", () => {
    expect(
      classifyGoogleCalendarScopes(
        `openid email ${GOOGLE_CALENDAR_SCOPES[0]} ${GOOGLE_CALENDAR_SCOPES[1]}`,
      ),
    ).toBe("ok");
    expect(
      classifyGoogleCalendarScopes(
        `openid,email,${GOOGLE_CALENDAR_SCOPES[0]},${GOOGLE_CALENDAR_SCOPES[1]}`,
      ),
    ).toBe("ok");
    expect(
      classifyGoogleCalendarScopes(
        "openid https://www.googleapis.com/auth/calendar.readonly",
      ),
    ).toBe("ok");
  });

  test("片方だけ許可されているときは missing_scopes", () => {
    expect(
      classifyGoogleCalendarScopes(`openid ${GOOGLE_CALENDAR_SCOPES[0]}`),
    ).toBe("missing_scopes");
    expect(
      classifyGoogleCalendarScopes(`openid ${GOOGLE_CALENDAR_SCOPES[1]}`),
    ).toBe("missing_scopes");
  });
});

describe("Google Calendar API のパース", () => {
  test("カレンダー一覧は summaryOverride を優先し、50文字までに丸める", () => {
    const parsed = parseGoogleCalendarList({
      items: [
        {
          id: "main@example.com",
          summary: "元の名前",
          summaryOverride: "自分で付けた名前",
          primary: true,
        },
        {
          id: "long@group.calendar.google.com",
          summary: "あ".repeat(60),
        },
        {
          id: "empty@group.calendar.google.com",
        },
      ],
      nextPageToken: "next-1",
    });

    expect(parsed.nextPageToken).toBe("next-1");
    expect(parsed.items).toEqual([
      { id: "main@example.com", name: "自分で付けた名前", primary: true },
      {
        id: "long@group.calendar.google.com",
        name: "あ".repeat(50),
        primary: false,
      },
      {
        id: "empty@group.calendar.google.com",
        name: "カレンダー",
        primary: false,
      },
    ]);
  });

  test("1件のエントリの形が不正なら parse エラー", () => {
    expect(() => parseGoogleCalendarEntry({ summary: "ID なし" })).toThrow(
      GoogleCalendarApiError,
    );
  });

  test("予定一覧は終日・時刻あり・cancelled・タイトルなしをそろえて返す", () => {
    const parsed = parseGoogleCalendarEvents({
      items: [
        {
          id: "ev-1",
          summary: "定例",
          status: "confirmed",
          start: { dateTime: "2026-12-08T10:00:00+09:00" },
          end: { dateTime: "2026-12-08T11:30:00+09:00" },
        },
        {
          id: "ev-2",
          summary: "休み",
          status: "confirmed",
          start: { date: "2026-12-09" },
          end: { date: "2026-12-10" },
        },
        {
          id: "ev-3",
          status: "confirmed",
          start: { date: "2026-12-10" },
        },
        {
          id: "ev-cancelled",
          summary: "中止",
          status: "cancelled",
          start: { date: "2026-12-11" },
          end: { date: "2026-12-12" },
        },
      ],
    });

    expect(parsed.events).toEqual([
      {
        uid: "ev-1",
        title: "定例",
        start: "2026-12-08T01:00:00.000Z",
        end: "2026-12-08T02:30:00.000Z",
        allDay: false,
      },
      {
        uid: "ev-2",
        title: "休み",
        start: "2026-12-09",
        end: "2026-12-10",
        allDay: true,
      },
      {
        uid: "ev-3",
        title: "（タイトルなし）",
        start: "2026-12-10",
        end: "2026-12-11",
        allDay: true,
      },
    ]);
  });
});

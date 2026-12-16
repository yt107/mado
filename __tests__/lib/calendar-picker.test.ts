import { describe, expect, test } from "vitest";

import {
  CALENDAR_SUBSCRIPTIONS_MAX,
  googleCalendarCandidates,
  initialGoogleCalendarSelection,
  shouldOfferGoogleCalendarPicker,
  type GoogleCalendarListItem,
} from "@/lib/widgets/calendar";

describe("shouldOfferGoogleCalendarPicker", () => {
  test("購読が 0 件なら true", () => {
    expect(shouldOfferGoogleCalendarPicker([])).toBe(true);
  });

  test("iCal だけ登録済みで上限未満なら true", () => {
    expect(
      shouldOfferGoogleCalendarPicker([{ source: "ical" }, { source: "ical" }]),
    ).toBe(true);
  });

  test("Google 連携の購読が 1 件でもあれば false（再連携時は出さない）", () => {
    expect(
      shouldOfferGoogleCalendarPicker([
        { source: "ical" },
        { source: "google" },
      ]),
    ).toBe(false);
  });

  test("iCal だけで上限に達しているときは false", () => {
    const full = Array.from({ length: CALENDAR_SUBSCRIPTIONS_MAX }, () => ({
      source: "ical" as const,
    }));
    expect(shouldOfferGoogleCalendarPicker(full)).toBe(false);
  });
});

describe("googleCalendarCandidates", () => {
  const calendars: GoogleCalendarListItem[] = [
    { id: "main@example.com", name: "メイン", primary: true },
    { id: "holiday@group.v.calendar.google.com", name: "祝日", primary: false },
  ];

  test("connected 以外は空配列を返す", () => {
    expect(
      googleCalendarCandidates({ status: "not_connected", calendars: [] }, []),
    ).toEqual([]);
    expect(
      googleCalendarCandidates({ status: "missing_scopes", calendars }, []),
    ).toEqual([]);
    expect(
      googleCalendarCandidates({ status: "reauth_required", calendars }, []),
    ).toEqual([]);
  });

  test("すでに登録済みの Google カレンダーは除く", () => {
    expect(
      googleCalendarCandidates({ status: "connected", calendars }, [
        { source: "google", googleCalendarId: "main@example.com" },
        { source: "ical", googleCalendarId: null },
      ]),
    ).toEqual([calendars[1]]);
  });
});

describe("initialGoogleCalendarSelection", () => {
  const calendars: GoogleCalendarListItem[] = [
    { id: "main@example.com", name: "メイン", primary: true },
    { id: "holiday@group.v.calendar.google.com", name: "祝日", primary: false },
  ];

  test("primary だけを初期選択にする", () => {
    expect(initialGoogleCalendarSelection(calendars, 10)).toEqual([
      "main@example.com",
    ]);
  });

  test("残り枠が 0 以下なら空配列を返す", () => {
    expect(initialGoogleCalendarSelection(calendars, 0)).toEqual([]);
    expect(initialGoogleCalendarSelection(calendars, -1)).toEqual([]);
  });

  test("primary がなければ空配列を返す", () => {
    expect(
      initialGoogleCalendarSelection(
        [{ id: "sub@example.com", name: "共有", primary: false }],
        5,
      ),
    ).toEqual([]);
  });
});

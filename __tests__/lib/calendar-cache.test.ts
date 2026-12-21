import { afterEach, describe, expect, test } from "vitest";

import {
  calendarDisplay,
  clearCalendarCaches,
  readCalendarCache,
  removeFromCalendarCache,
  removedSubscriptionIds,
  saveCalendarCache,
  updateCalendarCache,
  type CalendarCache,
} from "@/lib/calendar-cache";
import type {
  CalendarEvent,
  CalendarEventsResponse,
  CalendarSubscription,
} from "@/lib/widgets/calendar";

afterEach(() => {
  localStorage.clear();
});

function event(subscriptionId: string, title: string): CalendarEvent {
  return {
    id: `${subscriptionId}:${title}`,
    subscriptionId,
    title,
    start: "2026-12-04T01:00:00.000Z",
    end: "2026-12-04T02:00:00.000Z",
    allDay: false,
  };
}

function subscription(
  id: string,
  lastFetchedAt: string | null,
  lastError: string | null,
): CalendarSubscription {
  return {
    id,
    source: "ical",
    googleCalendarId: null,
    name: id,
    color: "blue",
    visible: true,
    lastFetchedAt,
    lastError,
  };
}

function response(
  subscriptions: CalendarSubscription[],
  events: CalendarEvent[],
): CalendarEventsResponse {
  return { subscriptions, events, googleCalendars: [] };
}

const earlier = "2026-12-03T00:40:00.000Z";
const later = "2026-12-03T09:00:00.000Z";
const nowIso = "2026-12-04T13:00:00.000Z";

describe("端末に残す予定の読み書き", () => {
  const cache: CalendarCache = {
    work: { fetchedAt: earlier, events: [event("work", "定例")] },
  };

  test("ウィジェットごとに残し、読み戻せる", () => {
    saveCalendarCache("widget_1", cache);
    expect(readCalendarCache("widget_1")).toEqual(cache);
    expect(readCalendarCache("widget_2")).toEqual({});
  });

  test("空になったら消す。壊れたものは読まずに消す", () => {
    saveCalendarCache("widget_1", cache);
    saveCalendarCache("widget_1", {});
    expect(localStorage.getItem("mado:calendar-events:widget_1")).toBeNull();

    localStorage.setItem("mado:calendar-events:widget_2", "{壊れた");
    expect(readCalendarCache("widget_2")).toEqual({});
    localStorage.setItem(
      "mado:calendar-events:widget_3",
      JSON.stringify({ work: { events: "形が違う" } }),
    );
    expect(readCalendarCache("widget_3")).toEqual({});
    expect(localStorage.getItem("mado:calendar-events:widget_3")).toBeNull();
  });

  test("消した購読は覚えておき、古い読み込みの書き戻しを防げる", () => {
    removeFromCalendarCache("widget_1", "work");
    expect(removedSubscriptionIds("widget_1").has("work")).toBe(true);
    expect(removedSubscriptionIds("widget_1").has("gym")).toBe(false);
    expect(removedSubscriptionIds("widget_2").size).toBe(0);
  });

  test("購読をひとつ消すと、その予定だけを除き、ほかは残す", () => {
    saveCalendarCache("widget_1", {
      work: { fetchedAt: earlier, events: [event("work", "定例")] },
      gym: { fetchedAt: earlier, events: [event("gym", "ヨガ")] },
    });
    removeFromCalendarCache("widget_1", "work");
    expect(readCalendarCache("widget_1")).toEqual({
      gym: { fetchedAt: earlier, events: [event("gym", "ヨガ")] },
    });
    // 最後のひとつを消したら、キャッシュごと消える
    removeFromCalendarCache("widget_1", "gym");
    expect(localStorage.getItem("mado:calendar-events:widget_1")).toBeNull();
    // 入っていない購読や、存在しないウィジェットを消しても何も起きない
    removeFromCalendarCache("widget_1", "work");
    removeFromCalendarCache("widget_2", "work");
  });

  test("ログアウト・退会では、すべてのウィジェットの分を消し、ほかのものは残す", () => {
    saveCalendarCache("widget_1", cache);
    saveCalendarCache("widget_2", cache);
    localStorage.setItem("mado:memo-draft:user_a:memo_1", "残る");
    clearCalendarCaches();
    expect(readCalendarCache("widget_1")).toEqual({});
    expect(readCalendarCache("widget_2")).toEqual({});
    expect(localStorage.getItem("mado:memo-draft:user_a:memo_1")).toBe("残る");
  });
});

describe("サーバーの答えで、端末に残す予定を新しくする", () => {
  test("読めたカレンダーは入れ替え、読めなかったカレンダーは前回の予定を残す。やめたものは消す", () => {
    const cache: CalendarCache = {
      work: { fetchedAt: earlier, events: [event("work", "古い定例")] },
      gym: { fetchedAt: earlier, events: [event("gym", "ヨガ")] },
      removed: { fetchedAt: earlier, events: [event("removed", "消した")] },
    };
    const next = updateCalendarCache(
      cache,
      response(
        [
          subscription("work", nowIso, null),
          subscription("gym", earlier, "読み込めませんでした（429）"),
        ],
        [event("work", "新しい定例")],
      ),
      ["work", "gym"],
    );
    expect(next).toEqual({
      work: { fetchedAt: nowIso, events: [event("work", "新しい定例")] },
      gym: cache.gym,
    });
  });

  test("隠しているカレンダーは答えに入らないが、登録が残っていれば前回の予定を残す", () => {
    // 仕事・家庭を表示していて、仕事を隠したあと（家庭だけの答えが返ってくる）
    const cache: CalendarCache = {
      work: { fetchedAt: earlier, events: [event("work", "定例")] },
      family: { fetchedAt: earlier, events: [event("family", "買い物")] },
    };
    const next = updateCalendarCache(
      cache,
      response(
        [subscription("family", nowIso, null)],
        [event("family", "新しい買い物")],
      ),
      ["work", "family"],
    );
    expect(next).toEqual({
      work: cache.work,
      family: { fetchedAt: nowIso, events: [event("family", "新しい買い物")] },
    });
  });

  test("読めたが予定がないカレンダーは、空の予定として残す", () => {
    const next = updateCalendarCache(
      { work: { fetchedAt: earlier, events: [event("work", "定例")] } },
      response([subscription("work", nowIso, null)], []),
      ["work"],
    );
    expect(next).toEqual({ work: { fetchedAt: nowIso, events: [] } });
  });
});

describe("画面に出す予定", () => {
  const cache: CalendarCache = {
    work: { fetchedAt: later, events: [event("work", "前回の定例")] },
    gym: { fetchedAt: earlier, events: [event("gym", "前回のヨガ")] },
  };

  test("読めたものはサーバーの予定、読めなかったものは前回の予定を出し、いちばん古い時点を返す", () => {
    const display = calendarDisplay(
      response(
        [
          subscription("work", later, "読み込めませんでした（429）"),
          subscription("gym", earlier, "読み込めませんでした（429）"),
          subscription("family", nowIso, null),
        ],
        [event("family", "誕生日")],
      ),
      cache,
      ["work", "gym", "family"],
      false,
    );
    expect(display.events.map((e) => e.title)).toEqual([
      "前回の定例",
      "前回のヨガ",
      "誕生日",
    ]);
    expect(display.staleAt).toBe(earlier);
    expect(display.missing).toBe(false);
  });

  test("読めず、端末にも残っていないカレンダーがあれば missing", () => {
    const display = calendarDisplay(
      response([subscription("new", null, "読み込めませんでした（429）")], []),
      cache,
      ["new"],
      false,
    );
    expect(display).toEqual({ events: [], staleAt: null, missing: true });
  });

  test("読み終わるまでは、前回の予定を「失敗」とせずに出す", () => {
    const display = calendarDisplay(null, cache, ["work"], false);
    expect(display.events.map((e) => e.title)).toEqual(["前回の定例"]);
    expect(display.staleAt).toBeNull();
  });

  test("API に届かなかったときは、前回の予定を出し、その時点を返す", () => {
    const display = calendarDisplay(null, cache, ["work", "family"], true);
    expect(display.events.map((e) => e.title)).toEqual(["前回の定例"]);
    expect(display.staleAt).toBe(later);
    expect(display.missing).toBe(true);
  });

  test("ボードにないカレンダー（消した直後）の予定は出さない", () => {
    const display = calendarDisplay(null, cache, ["gym"], false);
    expect(display.events.map((e) => e.title)).toEqual(["前回のヨガ"]);
  });

  test("読み終わった応答にないカレンダー（サーバーで非表示）の予定は、端末に残っていても出さない", () => {
    // 表示モードで、ボードの読み込みと予定の読み込みのあいだに非表示の保存が
    // 確定すると、ボードには残っていても応答には入らない。前回の予定で補うと、
    // 隠したはずの予定が出てしまう
    const display = calendarDisplay(
      response([subscription("family", nowIso, null)], []),
      cache,
      ["work", "family"],
      false,
    );
    expect(display.events).toEqual([]);
    expect(display.missing).toBe(false);
    expect(display.staleAt).toBeNull();
  });
});

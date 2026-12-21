import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { CalendarView } from "@/components/widgets/calendar-widget";
import {
  readCalendarSettings,
  type CalendarEvent,
  type CalendarSettings,
  type CalendarSubscription,
} from "@/lib/widgets/calendar";

// jsdom では大きさが測れないので、決めた大きさ（em）を返す。文字の大きさは 10px にする
let box = { width: 40, height: 30 };

beforeEach(() => {
  box = { width: 40, height: 30 };
  document.body.style.fontSize = "10px";
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(
        private callback: (entries: { contentRect: object }[]) => void,
      ) {}
      observe() {
        this.callback([
          { contentRect: { width: box.width * 10, height: box.height * 10 } },
        ]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.fontSize = "";
});

const now = new Date(2026, 10, 28, 12);
const openUrl =
  "https://calendar.google.com/calendar/r?authuser=taro%40gmail.com";

const subscriptions: CalendarSubscription[] = [
  {
    id: "work",
    source: "ical",
    googleCalendarId: null,
    name: "仕事",
    color: "blue",
    visible: true,
    lastFetchedAt: null,
    lastError: null,
  },
];

let nextId = 0;
function event(title: string, day: number, hour: number): CalendarEvent {
  return {
    id: `e${nextId++}`,
    subscriptionId: "work",
    title,
    start: new Date(2026, 10, day, hour).toISOString(),
    end: new Date(2026, 10, day, hour + 1).toISOString(),
    allDay: false,
  };
}

function view(
  size: { w: number; h: number },
  {
    events = [],
    settings = {},
    url = null,
    empty,
  }: {
    events?: CalendarEvent[];
    settings?: Partial<CalendarSettings>;
    url?: string | null;
    empty?: string;
  } = {},
) {
  return render(
    <CalendarView
      settings={{ ...readCalendarSettings({}), ...settings }}
      data={{ subscriptions, events }}
      now={now}
      size={size}
      openUrl={url}
      empty={empty}
    />,
  );
}

const month = () => screen.queryByRole("grid", { name: "2026年11月" });
const headings = () =>
  screen.queryAllByRole("heading").map((heading) => heading.textContent);

describe("CalendarView のリンク", () => {
  test("開く URL があれば、Google カレンダーを新しいタブで開くリンクを置く", () => {
    view({ w: 2, h: 2 }, { url: openUrl });
    const link = screen.getByRole("link", {
      name: "Google カレンダーを開く（新しいタブで開く）",
    });
    expect(link.getAttribute("href")).toBe(openUrl);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  test("開く URL がなければ、リンクにしない（編集モード、Google 以外のカレンダー）", () => {
    view({ w: 2, h: 2 });
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("CalendarView の並べ方", () => {
  const events = [
    event("チーム定例", 28, 10),
    event("歯医者", 28, 13),
    event("ジム", 29, 9),
    event("締め切り", 30, 17),
  ];

  test("2×2 は、月表示と、今日・明日・これからの予定を出す", () => {
    view({ w: 2, h: 2 }, { events });
    expect(month()).not.toBeNull();
    expect(headings()).toEqual([
      "今日・11月28日(土)2件",
      "明日・11月29日(日)1件",
      "これから",
    ]);
    expect(screen.getByText("締め切り")).toBeTruthy();
    expect(screen.getByText("11月30日(月) 17:00 – 18:00")).toBeTruthy();
  });

  test("横長は、左に月表示、右に予定を出す", () => {
    box = { width: 30, height: 13 };
    view({ w: 2, h: 1 }, { events });
    expect(month()).not.toBeNull();
    expect(headings()[0]).toBe("今日・11月28日(土)2件");
    expect(headings()[1]).toBe("明日・11月29日(日)1件");
  });

  test("横長で高さが足りないとき（スマホ）は、予定だけを出す", () => {
    box = { width: 24, height: 10.9 };
    view({ w: 2, h: 1 }, { events });
    expect(month()).toBeNull();
    // 幅が狭いので、日付は短い形
    expect(headings()[0]).toContain("今日・11/28(土)");
    expect(headings()[1]).toContain("明日・11/29(日)");
  });

  test("縦長の2×3（スマホ縦）は、上に月表示、下に予定を出す", () => {
    box = { width: 23, height: 39 };
    const { container } = view({ w: 2, h: 3 }, { events });
    expect(month()).not.toBeNull();
    // 上下に並べるときだけ、月表示と予定のあいだに線を引く
    expect(container.querySelector("hr")).not.toBeNull();
    expect(headings()[0]).toBe("今日・11月28日(土)2件");
    expect(screen.getByText("締め切り")).toBeTruthy();
  });

  test("ほぼ正方形の2×2は、左右に並べる", () => {
    box = { width: 23, height: 25 };
    const { container } = view({ w: 2, h: 2 }, { events });
    expect(month()).not.toBeNull();
    expect(container.querySelector("hr")).toBeNull();
  });

  test("1×1 は今日の予定と、余ったところに「これから」。今日の予定を切ると、月表示になる", () => {
    box = { width: 20, height: 13 };
    const { unmount } = view({ w: 1, h: 1 }, { events });
    expect(month()).toBeNull();
    expect(headings()).toEqual(["今日・11月28日(土)2件", "これから"]);
    // 明日の一覧がないので、「これから」は明日の予定から
    expect(screen.getByText("ジム")).toBeTruthy();
    unmount();

    view({ w: 1, h: 1 }, { events, settings: { showToday: false } });
    expect(month()).not.toBeNull();
    expect(headings()).toEqual([]);
  });

  test("1×1 で今日の予定がない日も、これからの予定で埋める", () => {
    box = { width: 20, height: 13 };
    view({ w: 1, h: 1 }, { events: events.slice(2) });
    expect(headings()).toEqual(["今日・11月28日(土)0件", "これから"]);
    expect(screen.getByText("予定はありません")).toBeTruthy();
    expect(screen.getByText("ジム")).toBeTruthy();
    expect(screen.getByText("締め切り")).toBeTruthy();
  });

  test("入りきらない予定は「ほか○件」にし、1件を1行にする", () => {
    box = { width: 20, height: 13 };
    const many = Array.from({ length: 8 }, (_, i) =>
      event(`予定${i + 1}`, 28, 8 + i),
    );
    view({ w: 1, h: 1 }, { events: many });
    const list = screen.getByRole("list");
    const shown = within(list).getAllByRole("listitem").length;
    expect(shown).toBeLessThan(8);
    expect(screen.getByText(`ほか${8 - shown}件`)).toBeTruthy();
    // 1行のときは、始まりの時刻だけを出す
    expect(within(list).getByText("08:00")).toBeTruthy();
  });

  test("これからの予定は、なければ出さない。設定で切ることもできる", () => {
    const { unmount } = view({ w: 2, h: 2 }, { events: events.slice(0, 3) });
    expect(headings()).not.toContain("これから");
    unmount();

    const off = view(
      { w: 2, h: 2 },
      { events, settings: { showUpcoming: false } },
    );
    expect(headings()).not.toContain("これから");
    off.unmount();

    // 今日と明日を切っているときは、予定がないことが分かるように出す
    view(
      { w: 2, h: 2 },
      { settings: { showToday: false, showTomorrow: false } },
    );
    expect(headings()).toEqual(["これから"]);
    expect(screen.getByText("予定はありません")).toBeTruthy();
  });

  test("読み直しに失敗しても、月表示と予定は残す", () => {
    box = { width: 30, height: 12.5 };
    render(
      <CalendarView
        settings={readCalendarSettings({})}
        data={{ subscriptions, events }}
        now={now}
        size={{ w: 2, h: 1 }}
        state={{ error: "失敗", updatedAt: now, loading: false }}
      />,
    );
    expect(screen.getByText(/更新に失敗/)).toBeTruthy();
    expect(month()).not.toBeNull();
    expect(screen.getByText("チーム定例")).toBeTruthy();
  });

  test("前の日の予定を見せているときは、いつの時点かを日付も付けて出す", () => {
    box = { width: 30, height: 12.5 };
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    yesterday.setHours(9, 40);
    render(
      <CalendarView
        settings={readCalendarSettings({})}
        data={{ subscriptions, events }}
        now={now}
        size={{ w: 2, h: 1 }}
        state={{ error: "失敗", updatedAt: yesterday, loading: false }}
      />,
    );
    expect(
      screen.getByText(
        `更新に失敗・${yesterday.getMonth() + 1}/${yesterday.getDate()} 9:40 時点`,
      ),
    ).toBeTruthy();
  });

  test("カレンダーが未登録なら、月表示と、登録の案内を出す", () => {
    view({ w: 2, h: 2 }, { empty: "カレンダーが未登録です" });
    expect(month()).not.toBeNull();
    expect(screen.getByText("カレンダーが未登録です")).toBeTruthy();
    expect(headings()).toEqual([]);
  });

  test("月表示だけのレイアウトでも、未登録・全部隠したときの案内を出す", () => {
    view(
      { w: 2, h: 2 },
      {
        empty: "表示するカレンダーがありません",
        settings: {
          showMonth: true,
          showToday: false,
          showTomorrow: false,
          showUpcoming: false,
        },
      },
    );
    expect(month()).not.toBeNull();
    expect(screen.getByText("表示するカレンダーがありません")).toBeTruthy();
  });

  test("幅が1マスなら、案内を優先して月表示を出さない", () => {
    view(
      { w: 1, h: 1 },
      {
        empty: "表示するカレンダーがありません",
        settings: {
          showMonth: true,
          showToday: false,
          showTomorrow: false,
          showUpcoming: false,
        },
      },
    );
    // 幅1マスでは月表示の高さを決められず、案内が押し出されて見えなくなるため、
    // 空の月表示（予定の情報を持たない）は省略する
    expect(month()).toBeNull();
    expect(screen.getByText("表示するカレンダーがありません")).toBeTruthy();
  });
});

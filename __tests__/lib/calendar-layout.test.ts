import { describe, expect, test } from "vitest";

import {
  calendarParts,
  COMFORTABLE,
  COMPACT,
  fitSections,
  monthBeside,
  pickListSizes,
  splitColumns,
  stackedMonthHeight,
  type SectionInput,
} from "@/lib/widgets/calendar-layout";

const day = (count: number): SectionInput => ({ kind: "day", count });
const upcoming = (count: number): SectionInput => ({ kind: "upcoming", count });

describe("fitSections", () => {
  // 詰めた形：見出し 1.9、1件 1.5、すきま 0.3、「ほか○件」は 0.3 + 1.2、一覧のあいだ 0.8
  test("全部入るときは、全部出す", () => {
    expect(fitSections(100, [day(3), day(2), upcoming(4)], COMPACT)).toEqual([
      3, 2, 4,
    ]);
    expect(fitSections(Infinity, [day(50)], COMPACT)).toEqual([50]);
  });

  test("入りきらないときは、「ほか○件」の高さを残して切る", () => {
    // 5件なら 1.9 + 1.5×5 + 0.3×4 = 10.6
    expect(fitSections(10.6, [day(5)], COMPACT)).toEqual([5]);
    // 少し足りなければ、4件と「ほか1件」（10.3）
    expect(fitSections(10.5, [day(5)], COMPACT)).toEqual([4]);
    expect(fitSections(10.2, [day(5)], COMPACT)).toEqual([3]);
  });

  test("今日が多くても、明日を1件は出す", () => {
    const [today, tomorrow] = fitSections(13, [day(9), day(4)], COMPACT);
    expect(tomorrow).toBe(1);
    expect(today).toBeGreaterThan(1);
    expect(today).toBeLessThan(9);
  });

  test("「これから」は、今日と明日のあとで余ったところに出す", () => {
    // 今日と明日で 1.9 + 1.5 + 0.8 + 1.9 + 1.5 = 7.6。「これから」の1件目まで入るのは 11.8 から
    const sections = [day(1), day(1), upcoming(5)];
    expect(fitSections(11.7, sections, COMPACT)).toEqual([1, 1, null]);
    expect(fitSections(11.8, sections, COMPACT)).toEqual([1, 1, 1]);
    expect(fitSections(13.6, sections, COMPACT)).toEqual([1, 1, 2]);
    // 今日と明日が切れているあいだは、出さない
    expect(fitSections(11.8, [day(6), day(1), upcoming(5)], COMPACT)).toEqual([
      2,
      1,
      null,
    ]);
  });

  test("予定のない日も、見出しと「予定はありません」を出す", () => {
    expect(fitSections(20, [day(0), day(0)], COMPACT)).toEqual([0, 0]);
  });

  test("高さがとても小さくても、いちばん前の一覧は出す", () => {
    expect(fitSections(1, [day(3), day(2)], COMPACT)).toEqual([1, null]);
    expect(fitSections(0, [], COMPACT)).toEqual([]);
  });
});

describe("pickListSizes", () => {
  test("ゆったりした形で全部入るなら、ゆったりした形にする", () => {
    expect(pickListSizes(13.6, [[day(3)]])).toBe(COMFORTABLE);
    expect(pickListSizes(13.6, [[day(0)], [day(0)]])).toBe(COMFORTABLE);
  });

  test("どれかが入りきらなければ、詰めた形にする", () => {
    expect(pickListSizes(13.6, [[day(5)]])).toBe(COMPACT);
    expect(pickListSizes(13.6, [[day(1)], [day(5)]])).toBe(COMPACT);
    // 「これから」を1件も出せないとき
    expect(pickListSizes(13.6, [[day(2), upcoming(3)]])).toBe(COMPACT);
  });

  test("「これから」は、1件でも出せればよい", () => {
    expect(pickListSizes(32, [[day(3), day(2), upcoming(30)]])).toBe(
      COMFORTABLE,
    );
  });
});

describe("splitColumns", () => {
  const today = { kind: "day" as const, name: "今日" };
  const tomorrow = { kind: "day" as const, name: "明日" };
  const later = { kind: "upcoming" as const, name: "これから" };
  const names = (columns: { name: string }[][]) =>
    columns.map((column) => column.map(({ name }) => name));

  test("狭ければ、縦に1列で並べる", () => {
    expect(names(splitColumns([today, tomorrow, later], 20, true))).toEqual([
      ["今日", "明日", "これから"],
    ]);
    expect(names(splitColumns([today, tomorrow, later], 25, false))).toEqual([
      ["今日", "明日", "これから"],
    ]);
    expect(names(splitColumns([], 50, true))).toEqual([[]]);
  });

  test("横長（高さが1マス）なら、前から1列ずつに分ける", () => {
    expect(names(splitColumns([today, tomorrow, later], 24, true))).toEqual([
      ["今日"],
      ["明日", "これから"],
    ]);
    expect(names(splitColumns([today, tomorrow, later], 40, true))).toEqual([
      ["今日"],
      ["明日"],
      ["これから"],
    ]);
    expect(names(splitColumns([today], 40, true))).toEqual([["今日"]]);
  });

  test("高さがあって広ければ、今日・明日と、これからに分ける", () => {
    expect(names(splitColumns([today, tomorrow, later], 40, false))).toEqual([
      ["今日", "明日"],
      ["これから"],
    ]);
    expect(names(splitColumns([today, tomorrow], 40, false))).toEqual([
      ["今日", "明日"],
    ]);
  });
});

describe("calendarParts", () => {
  const all = {
    showMonth: true,
    showToday: true,
    showTomorrow: true,
    showUpcoming: true,
  };
  const part = (
    size: { w: number; h: number },
    settings: Partial<typeof all> = {},
    height = 30,
  ) => calendarParts(size, { ...all, ...settings }, height);

  test("1×1 は、今日の予定と、余ったところに「これから」を出す", () => {
    expect(part({ w: 1, h: 1 })).toEqual({
      month: false,
      today: true,
      tomorrow: false,
      upcoming: true,
    });
    expect(part({ w: 1, h: 1 }, { showUpcoming: false }).upcoming).toBe(false);
  });

  test("1×1 で今日の予定を切ると、月表示、それも切ると明日の予定を出す", () => {
    // 月表示のときは、「これから」を出さない
    expect(part({ w: 1, h: 1 }, { showToday: false })).toEqual({
      month: true,
      today: false,
      tomorrow: false,
      upcoming: false,
    });
    expect(
      part({ w: 1, h: 1 }, { showToday: false, showMonth: false }),
    ).toEqual({ month: false, today: false, tomorrow: true, upcoming: true });
  });

  test("横長は、高さが足りれば月表示も出す", () => {
    expect(part({ w: 2, h: 1 }, {}, 13).month).toBe(true);
    // スマホの1マスの高さ
    expect(part({ w: 2, h: 1 }, {}, 11)).toEqual({
      month: false,
      today: true,
      tomorrow: true,
      upcoming: true,
    });
    // 予定を全部切っていれば、高さが足りなくても月表示を出す
    expect(
      part(
        { w: 2, h: 1 },
        { showToday: false, showTomorrow: false, showUpcoming: false },
        11,
      ).month,
    ).toBe(true);
  });

  test("ほかの大きさは、設定のとおりに出す", () => {
    expect(part({ w: 2, h: 2 })).toEqual({
      month: true,
      today: true,
      tomorrow: true,
      upcoming: true,
    });
    expect(
      part({ w: 1, h: 2 }, { showMonth: false, showUpcoming: false }),
    ).toEqual({ month: false, today: true, tomorrow: true, upcoming: false });
  });
});

describe("monthBeside", () => {
  test("幅が1マスなら、月表示を上に置く", () => {
    expect(monthBeside({ w: 1 }, { width: 18, height: 40 })).toBe(false);
  });

  test("横に2マス以上で、縦長でなければ、左に置く", () => {
    // PC の2×2、スマホ縦の2×2（ほぼ正方形）、横長
    expect(monthBeside({ w: 2 }, { width: 40, height: 30 })).toBe(true);
    expect(monthBeside({ w: 2 }, { width: 23, height: 25 })).toBe(true);
    expect(monthBeside({ w: 2 }, { width: 30, height: 13 })).toBe(true);
  });

  test("縦長（スマホ縦の2×3）なら、上に置く", () => {
    expect(monthBeside({ w: 2 }, { width: 23, height: 39 })).toBe(false);
  });

  test("測る前は、大きさ（マスの数）で決める", () => {
    expect(monthBeside({ w: 2 }, null)).toBe(true);
    expect(monthBeside({ w: 1 }, null)).toBe(false);
  });
});

describe("stackedMonthHeight", () => {
  test("ふつうは、幅から決まる高さにする（1行はマスの幅の0.8倍）", () => {
    // 月の名前と曜日 4.2 + 6週 × (35 / 7 × 0.8 = 4)
    expect(stackedMonthHeight(35, 100, 6)).toBeCloseTo(28.2);
  });

  test("高さの55%を超えないので、下に予定の場所が残る", () => {
    expect(stackedMonthHeight(23, 30, 6)).toBeCloseTo(16.5);
  });

  test("週が少ない月は、低くなる", () => {
    expect(stackedMonthHeight(35, 100, 5)).toBeLessThan(
      stackedMonthHeight(35, 100, 6),
    );
  });
});

import type { CalendarSettings } from "./calendar";

// カレンダーの、大きさごとの並べ方。寸法はどれも em（ウィジェットの文字の大きさの何倍か）で考える。
// 入る件数を計算で決めるので、見た目（calendar-widget.tsx）も、ここの寸法で描く

// 予定の一覧の寸法。ゆったり（1件が2行：題名と時刻）と、詰めた形（1件が1行：時刻と題名）
export type ListSizes = {
  // 1件を1行で出すか
  singleLine: boolean;
  // 見出し（「今日・11月6日(金)」）と、その下のすきま
  header: number;
  headerGap: number;
  // 予定1件の高さと、予定どうしのすきま
  row: number;
  rowGap: number;
  // 「予定はありません」と「ほか○件」の高さ
  empty: number;
  more: number;
  // 「今日」と「明日」などのあいだ
  sectionGap: number;
};

export const COMFORTABLE: ListSizes = {
  singleLine: false,
  header: 1.5,
  headerGap: 0.6,
  row: 2.7,
  rowGap: 0.7,
  empty: 1.3,
  more: 1.2,
  sectionGap: 1.1,
};

export const COMPACT: ListSizes = {
  singleLine: true,
  header: 1.5,
  headerGap: 0.4,
  row: 1.5,
  rowGap: 0.3,
  empty: 1.3,
  more: 1.2,
  sectionGap: 0.8,
};

// 一覧を左右に並べるときの、列のすきま
export const COLUMN_GAP = 1.4;

export type SectionInput = {
  kind: "day" | "upcoming";
  count: number;
};

function sectionHeight(
  { kind, count }: SectionInput,
  visible: number,
  sizes: ListSizes,
) {
  const head = sizes.header + sizes.headerGap;
  if (count === 0) return head + sizes.empty;
  const rows = visible * sizes.row + (visible - 1) * sizes.rowGap;
  // 「これから」は先まで続くので、入る件数だけを出し、「ほか○件」は出さない
  const more =
    kind === "day" && visible < count ? sizes.rowGap + sizes.more : 0;
  return head + rows + more;
}

// 高さに入るように、それぞれの一覧で出す件数を決める（null は、一覧ごと出さない）。
// 今日・明日を1件ずつ出してから、残りを今日、明日の順に使う。「これから」は、そのあとで余ったところに出す
export function fitSections(
  height: number,
  sections: SectionInput[],
  sizes: ListSizes,
): (number | null)[] {
  const visible: (number | null)[] = sections.map(() => null);
  const fits = () => {
    let total = 0;
    for (const [i, section] of sections.entries()) {
      const count = visible[i] ?? null;
      if (count === null) continue;
      if (total > 0) total += sizes.sectionGap;
      total += sectionHeight(section, count, sizes);
    }
    // 計算の小さな誤差で、ぎりぎり入るものが外れないようにする
    return total <= height + 0.01;
  };

  for (const kind of ["day", "upcoming"] as const) {
    const group = [...sections.entries()].filter(([, s]) => s.kind === kind);
    for (const [i, section] of group) {
      visible[i] = Math.min(section.count, 1);
      // いちばん前の一覧は、入らなくても出す（下は切れる）
      if (i > 0 && !fits()) {
        visible[i] = null;
        break;
      }
    }
    for (const [i, section] of group) {
      const least = visible[i] ?? null;
      if (least === null) continue;
      for (let count = section.count; count >= least; count--) {
        visible[i] = count;
        if (fits()) break;
      }
    }
  }
  return visible;
}

// 一覧の詰め方を選ぶ。ゆったりした形で、どの列も、すべての一覧を出せて、
// 今日・明日の予定が全部入るなら、ゆったりした形。入らなければ、詰めた形にして、なるべく多く出す
export function pickListSizes(
  height: number,
  columns: SectionInput[][],
): ListSizes {
  const roomy = columns.every((sections) =>
    fitSections(height, sections, COMFORTABLE).every((visible, i) => {
      const section = sections[i];
      if (visible === null || !section) return false;
      return section.kind === "upcoming" || visible === section.count;
    }),
  );
  return roomy ? COMFORTABLE : COMPACT;
}

// 一覧を並べる列の数。1行の高さなら狭い列も使い、高さがあれば広いときだけ列を分ける
const MIN_COLUMN = { short: 10, tall: 16 };

// 一覧を列に分ける。
// - 1行の高さ：今日｜明日（と、これから）のように、前から1列ずつ
// - 2行以上：今日と明日｜これから
export function splitColumns<T extends { kind: "day" | "upcoming" }>(
  sections: T[],
  width: number,
  short: boolean,
): T[][] {
  const min = short ? MIN_COLUMN.short : MIN_COLUMN.tall;
  const max = Math.floor((width + COLUMN_GAP) / (min + COLUMN_GAP));
  if (max < 2 || sections.length < 2) return [sections];
  if (!short) {
    const days = sections.filter((section) => section.kind === "day");
    const upcoming = sections.filter((section) => section.kind !== "day");
    return [days, upcoming].filter((column) => column.length > 0);
  }
  const count = Math.min(max, sections.length);
  return Array.from({ length: count }, (_, i) =>
    i < count - 1 ? sections.slice(i, i + 1) : sections.slice(i),
  );
}

// 縦長とみなす、高さと幅の比。スマホ縦の2×3（幅の約1.6倍の高さ）は縦長、2×2（ほぼ正方形）は違う
const TALL_RATIO = 1.3;

// 月表示を、予定の左に並べるか。横に2マス以上で、縦長でない場所だけ。
// 縦長の場所で左右に並べると、幅の狭い月表示が上に寄り、下が空くので、上下に並べる
export function monthBeside(
  size: { w: number },
  box: { width: number; height: number } | null,
): boolean {
  if (size.w < 2) return false;
  return !box || box.height <= box.width * TALL_RATIO;
}

// 上下に並べるときの、月表示の高さ（em）。
// 月の名前と曜日の行に、週の数だけ行を足す。1行の高さはマスの幅の0.8倍まで、全体は高さの55%まで（残りは予定）
const MONTH_HEAD = 4.2;
const ROW_PER_CELL_WIDTH = 0.8;
const MONTH_SHARE = 0.55;

export function stackedMonthHeight(
  width: number,
  height: number,
  weeks: number,
): number {
  const natural = MONTH_HEAD + weeks * (width / 7) * ROW_PER_CELL_WIDTH;
  return Math.min(natural, height * MONTH_SHARE);
}

// 横長（高さが1マス）で、月表示の6週間が入る高さ。スマホの1マスの高さでは入らない
const MONTH_MIN_HEIGHT = 12;

type Parts = Pick<
  CalendarSettings,
  "showMonth" | "showToday" | "showTomorrow" | "showUpcoming"
>;

export type CalendarParts = {
  month: boolean;
  today: boolean;
  tomorrow: boolean;
  upcoming: boolean;
};

// 大きさと設定から、出すものを決める。
// - 1×1：今日の予定。今日の予定を切っていれば月表示、それも切っていれば明日の予定。
//   月表示でなければ、余ったところに「これから」を出す（今日の予定がない日に、空かないように）
// - 横長（高さが1マス）：高さが足りなければ、月表示をやめて予定だけにする
// - ほか：設定のとおり
export function calendarParts(
  size: { w: number; h: number },
  settings: Parts,
  height: number,
): CalendarParts {
  const { showMonth, showToday, showTomorrow, showUpcoming } = settings;
  if (size.w === 1 && size.h === 1) {
    const month = !showToday && showMonth;
    return {
      month,
      today: showToday,
      tomorrow: !showToday && !month && showTomorrow,
      upcoming: !month && showUpcoming,
    };
  }
  const lists = showToday || showTomorrow || showUpcoming;
  const month =
    showMonth && (size.h > 1 || !lists || height >= MONTH_MIN_HEIGHT);
  return {
    month,
    today: showToday,
    tomorrow: showTomorrow,
    upcoming: showUpcoming,
  };
}

"use client";

import { CalendarDays } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { api } from "@/lib/api-client";
import { sampleCalendar } from "@/lib/board/sample-remote";
import type { BoardWidget } from "@/lib/board/schema";
import { cx } from "@/lib/cx";
import { useBoxSize } from "@/lib/hooks/use-box-size";
import { useNow } from "@/lib/hooks/use-now";
import {
  calendarDisplay,
  readCalendarCache,
  removedSubscriptionIds,
  saveCalendarCache,
  updateCalendarCache,
  type CalendarCache,
} from "@/lib/calendar-cache";
import { useRemoteData, type RemoteData } from "@/lib/hooks/use-remote-data";
import {
  CALENDAR_COLORS,
  calendarRange,
  dayLabel,
  eventsOfSubscriptions,
  eventShortTimeLabel,
  eventsOn,
  eventTimeLabel,
  googleCalendarOpenUrl,
  monthGrid,
  readCalendarSettings,
  shortDayLabel,
  tomorrowOf,
  upcomingEvents,
  weekdayLabels,
  type CalendarEvent,
  type CalendarEventsResponse,
  type CalendarSettings,
  type ListedEvent,
} from "@/lib/widgets/calendar";
import {
  calendarParts,
  COLUMN_GAP,
  fitSections,
  monthBeside,
  pickListSizes,
  splitColumns,
  stackedMonthHeight,
  type ListSizes,
} from "@/lib/widgets/calendar-layout";
import { localDateString } from "@/lib/widgets/countdown";

import { RemoteStatus } from "./remote-status";
import { useSampleMode } from "./sample-mode";

type Size = { w: number; h: number };

// カレンダー（画面設計「ウィジェット一覧」のカレンダー）。月表示と、今日・明日・これからの予定。
// 予定は、サーバーが iCal を読んで返す（/api/widgets/:widgetId/calendar-events）
export function CalendarWidget({
  widget,
  size,
  openLink = false,
  editing = false,
}: {
  widget: BoardWidget;
  size: Size;
  // 表示モード。Google カレンダーを登録していれば、押すと Google カレンダーを開く
  openLink?: boolean;
  // 編集モード。画面の表示・非表示が保存より先に進むため、読む購読を画面から伝える
  editing?: boolean;
}) {
  const settings = readCalendarSettings(widget.settings);
  const now = useNow();
  const sample = useSampleMode();
  if (!now) return null;
  return sample ? (
    <CalendarView
      settings={settings}
      data={sampleCalendar(now)}
      now={now}
      size={size}
    />
  ) : (
    <LiveCalendar
      widget={widget}
      settings={settings}
      now={now}
      size={size}
      openLink={openLink}
      editing={editing}
    />
  );
}

// 予定を読み、読めたカレンダーの予定を端末に残す（読めなかったカレンダーは前回の予定を残したまま）
async function loadEvents(
  widgetId: string,
  from: string,
  to: string,
  subscriptionIds: string[],
  registeredIds: string[],
  // 編集モードでは true。画面の表示・非表示が保存より先に進むため、読む購読を明示する。
  // 表示モードでは送らない（画面はサーバーの状態を映すだけなので、サーバー側で
  // 非表示を除くほうが、保存が届いたあとの読み込みに早く追いつく）
  explicit: boolean,
  signal?: AbortSignal,
): Promise<{ response: CalendarEventsResponse; cache: CalendarCache }> {
  const res = await api.widgets[":widgetId"]["calendar-events"].$get({
    param: { widgetId },
    query: explicit
      ? { from, to, subscriptions: subscriptionIds.join(",") }
      : { from, to },
  });
  if (!res.ok) {
    throw new Error("予定を読み込めませんでした");
  }
  const response = await res.json();
  // 破棄された読み込み（表示する購読が変わった、次の読み込みが始まった）なら、
  // キャッシュを書きかえない。遅れて届いた古い予定で、新しい予定を上書きしないように
  if (signal?.aborted) {
    throw new Error("予定を読み込めませんでした");
  }
  const cache = updateCalendarCache(
    readCalendarCache(widgetId),
    response,
    registeredIds,
  );
  // 消した購読は書き戻さない。消す前に始まったこの読み込みの応答には
  // その購読が入っていることがあるが、サーバーではもう消えている
  for (const id of removedSubscriptionIds(widgetId)) {
    delete cache[id];
  }
  saveCalendarCache(widgetId, cache);
  return { response, cache };
}

function LiveCalendar({
  widget,
  settings,
  now,
  size,
  openLink,
  editing,
}: {
  widget: BoardWidget;
  settings: CalendarSettings;
  now: Date;
  size: Size;
  openLink: boolean;
  editing: boolean;
}) {
  const subscriptions = widget.calendarSubscriptions ?? [];
  const visible = subscriptions.filter((s) => s.visible);
  const { from, to } = calendarRange(now, settings.weekStart);
  // 表示する購読先や期間（日付が変わった、週の始まりを変えた）が変わったら、すぐ読み直す。
  // 読む購読先は画面から伝える（表示・非表示の保存が終わる前に読み直しても、予定が欠けないように）
  const visibleIds = visible.map((s) => s.id).toSorted();
  // 登録している購読先の ID もキーに含める。購読先を足したり消したりしても
  // 表示対象が変わらないことがあるが、読み直さないと途中の読み込みが続き、
  // 消した購読先の予定がキャッシュに復活してしまうため
  const registeredIds = subscriptions.map((s) => s.id).toSorted();
  const key =
    visibleIds.length > 0
      ? `${from}:${to}:${visibleIds.join(",")}:${registeredIds.join(",")}`
      : null;
  const state = useRemoteData(
    key,
    (signal) =>
      loadEvents(
        widget.id,
        from,
        to,
        visibleIds,
        registeredIds,
        editing,
        signal,
      ),
    settings.refreshMinutes * 60_000,
  );
  // 端末に残っている前回の予定（読み終わるまでと、API に届かなかったときに出す）。
  // 読み直しているあいだも、いちばん新しい取得結果を使う（開いた時点のものに戻さない）。
  // 前の描画との比較で、読み終わったときだけ取り込む（React が認める、描画中の状態の調整）
  const [latestCache, setLatestCache] = useState(() =>
    readCalendarCache(widget.id),
  );
  const [readData, setReadData] = useState(state.data);
  if (state.data !== readData) {
    setReadData(state.data);
    if (state.data) setLatestCache(state.data.cache);
  }
  const response = state.data?.response ?? null;
  const display = calendarDisplay(
    response,
    state.data?.cache ?? latestCache,
    visible.map((s) => s.id),
    state.error !== null && response === null,
  );
  // 「更新に失敗・○時点」の時点。前回の予定を見せているカレンダーがあるときと、
  // API に届かず、前に読めた内容を見せているときに出す（古いほうの時点）
  const staleTimes = [
    display.staleAt ? new Date(display.staleAt) : null,
    state.error ? state.updatedAt : null,
  ].filter((time): time is Date => time !== null);
  const staleAt = staleTimes.length
    ? new Date(Math.min(...staleTimes.map((time) => time.getTime())))
    : null;
  const status: ViewStatus = {
    // 前回の予定があれば、「読み込み中…」ではなく前回の予定を出しておく
    loading: state.loading && display.events.length === 0,
    error:
      staleAt || display.missing || state.error
        ? "予定を読み込めませんでした"
        : null,
    updatedAt: staleAt,
  };

  if (subscriptions.length === 0) {
    return (
      <CalendarView
        settings={settings}
        data={{ subscriptions: [], events: [] }}
        now={now}
        size={size}
        empty="カレンダーが未登録です。編集モードでカレンダーを登録してください"
      />
    );
  }
  if (visible.length === 0) {
    return (
      <CalendarView
        settings={settings}
        data={{ subscriptions: [], events: [] }}
        now={now}
        size={size}
        empty="表示するカレンダーがありません。編集モードで出したいカレンダーを表示にしてください"
      />
    );
  }
  return (
    <CalendarView
      settings={settings}
      // 名前と色は、ボードの値（編集ですぐ変わる）を使う。
      // 予定も、表示している購読先のものだけを出す（隠したり消したりした購読先の予定が残らないように）
      data={{
        subscriptions: visible,
        events: eventsOfSubscriptions(display.events, visible),
      }}
      now={now}
      size={size}
      state={status}
      openUrl={
        openLink
          ? googleCalendarOpenUrl(response?.googleCalendars ?? [], visible)
          : null
      }
    />
  );
}

// 読み込みの状態。読めなかったときの「更新に失敗・○時点」（updatedAt）と「予定を読み込めませんでした」に使う
type ViewStatus = Pick<RemoteData<unknown>, "loading" | "error" | "updatedAt">;

type ViewProps = {
  settings: CalendarSettings;
  data: Pick<CalendarEventsResponse, "subscriptions" | "events">;
  now: Date;
  size: Size;
  state?: ViewStatus;
  empty?: string;
  // 押したときに開く URL（表示モードで、Google カレンダーを登録しているときだけ）
  openUrl?: string | null;
};

// 予定の一覧の1つ（今日、明日、これから）
type Section = {
  kind: "day" | "upcoming";
  title: string;
  // 見出しに出す日付。「これから」にはない
  date: string | null;
  events: ListedEvent[];
};

// 大きさごとの並べ方（calendar-layout.ts）
// - 1×1：今日の予定。下が余れば、これからの予定
// - 横長（高さが1マス）：左に月表示、右に今日・明日の予定
// - 横も縦も2マス以上：左に縦いっぱいの月表示、右に今日・明日・これからの予定
// - 縦長（幅が1マス、またはスマホ縦の2×3のように高さが幅よりずっと大きい）：
//   上に月表示、下に今日・明日・これからの予定。幅が2マス以上なら、月表示を幅いっぱいに広げる
export function CalendarView({
  settings,
  data,
  now,
  size,
  state,
  empty,
  openUrl,
}: ViewProps) {
  // 月表示が入るかどうかは、実際の高さで決める。「更新に失敗」の行が出ても月表示が消えないように、全体の高さを使う
  const [ref, box] = useBoxSize<HTMLDivElement>();
  const today = localDateString(now);
  const tomorrow = tomorrowOf(today);
  const colors = new Map(
    data.subscriptions.map((s) => [s.id, CALENDAR_COLORS[s.color]]),
  );
  const short = size.h === 1;
  const parts = calendarParts(size, settings, box?.height ?? Infinity);
  const side = parts.month && monthBeside(size, box);

  const day = (title: string, date: string): Section => ({
    kind: "day",
    title,
    date,
    events: eventsOn(data.events, date).map((event) => ({ event, date })),
  });
  const days = [
    ...(parts.today ? [day("今日", today)] : []),
    ...(parts.tomorrow ? [day("明日", tomorrow)] : []),
  ];
  // 「これから」は、明日を出すならあさってから、出さないなら明日から（明日の予定が抜けないように）
  const upcoming: Section = {
    kind: "upcoming",
    title: "これから",
    date: null,
    events: parts.upcoming
      ? upcomingEvents(
          data.events,
          parts.tomorrow ? tomorrowOf(tomorrow) : tomorrow,
        )
      : [],
  };
  // 「これから」は、予定がなければ出さない（今日・明日を切っているときは、ないことが分かるように出す）
  const sections =
    upcoming.events.length > 0 || (parts.upcoming && days.length === 0)
      ? [...days, upcoming]
      : days;
  const hasLists = parts.today || parts.tomorrow || parts.upcoming;
  // 未登録・全部隠したときの案内も、予定の一覧と同じ場所に出す（月表示の横や下に残るように）
  const hasContent = hasLists || empty !== undefined;
  // 幅が2マス以上の縦長では、月表示を上に、幅いっぱいに広げる。高さは、下の予定の分を残して決める
  const stackedHeight =
    parts.month && !side && hasContent && size.w >= 2 && box
      ? stackedMonthHeight(
          box.width,
          box.height,
          monthGrid(now.getFullYear(), now.getMonth(), settings.weekStart)
            .length / 7,
        )
      : null;
  const message = state?.loading ? "読み込み中…" : null;
  // 1行の高さでは、名前の行をやめて、最初の見出しにアイコンを付ける
  const iconInList = !parts.month && short && sections.length > 0 && !message;
  const title = !parts.month && !iconInList;

  return (
    <div ref={ref} className="relative flex h-full flex-col">
      {(title || (state?.error && state.updatedAt)) && (
        <div className="mb-[0.8em] flex items-center justify-between gap-[0.5em]">
          {title ? (
            <p className="flex items-center gap-[0.4em] font-bold">
              <CalendarDays aria-hidden className="size-[1.05em]" />
              カレンダー
            </p>
          ) : (
            <span />
          )}
          {state?.error && state.updatedAt && (
            <RemoteStatus state={state} now={now} />
          )}
        </div>
      )}
      {state?.error && !state.updatedAt && (
        <p className="mb-[0.6em] text-[0.85em] text-danger">
          予定を読み込めませんでした
        </p>
      )}
      <div
        className={cx(
          "flex min-h-0 flex-1",
          side ? "flex-row gap-[1.4em]" : "flex-col",
        )}
        // 測り終わるまでは隠す（月表示が一瞬だけ出て消えないように）
        style={{ visibility: box ? undefined : "hidden" }}
      >
        {/* 幅が1マスでは月表示の高さを決められず、案内が月表示の下に押し出されて
            見えなくなる。空の月表示は予定の情報を持たないので、案内だけを出す */}
        {parts.month && !(empty !== undefined && size.w === 1) && (
          <MonthView
            now={now}
            settings={settings}
            events={data.events}
            colors={colors}
            // 横に並べるときと、月表示だけのときは、高さいっぱいに広げる。
            // 縦長で上に置くときは、決めた高さいっぱいに広げる
            fill={side || !hasContent || stackedHeight !== null}
            roomy={!short}
            height={stackedHeight}
            className={
              stackedHeight !== null
                ? "shrink-0"
                : !side || !hasContent
                  ? undefined
                  : short
                    ? "w-[min(48%,115cqh)] shrink-0"
                    : size.w === 2
                      ? "w-1/2 shrink-0"
                      : "w-[45%] shrink-0"
            }
          />
        )}
        {parts.month &&
          !(empty !== undefined && size.w === 1) &&
          !side &&
          hasContent && <hr className="my-[1em] border-line" />}
        {empty ? (
          // 未登録・全部隠したときの案内。予定の一覧がないレイアウト（月表示だけ）でも出す
          <p className="min-w-0 flex-1 text-[0.9em] leading-relaxed text-ink-3">
            {empty}
          </p>
        ) : (
          hasLists &&
          (message ? (
            <p className="min-w-0 flex-1 text-[0.9em] leading-relaxed text-ink-3">
              {message}
            </p>
          ) : (
            <EventLists
              sections={sections}
              colors={colors}
              short={short}
              icon={iconInList}
            />
          ))
        )}
      </div>
      {openUrl && (
        // ウィジェットのどこを押しても開くよう、余白（28px × 拡大率）の分も広げて、カード全体を覆う
        <a
          href={openUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="absolute -inset-[calc(28px*var(--scale,1))] rounded-[calc(19px*var(--scale,1))] focus-visible:-outline-offset-2"
        >
          <span className="sr-only">
            Google カレンダーを開く（新しいタブで開く）
          </span>
        </a>
      )}
    </div>
  );
}

// 1日に出す点の数（予定のあるカレンダーの色。多い日は、ここまで）
const MAX_DOTS = 3;

// 月表示。fill なら、置かれた場所の高さいっぱいに広げ、文字もマスの大きさに合わせる
function MonthView({
  now,
  settings,
  events,
  colors,
  fill,
  roomy,
  height = null,
  className,
}: {
  now: Date;
  settings: CalendarSettings;
  events: CalendarEvent[];
  colors: Map<string, string>;
  fill: boolean;
  // 縦に余裕があれば、月の名前の下を空ける
  roomy: boolean;
  // 高さ（em）。上下に並べるときに決める。fill の中の [container-type:size] は、高さが決まっていないとつぶれる
  height?: number | null;
  className?: string;
}) {
  const today = localDateString(now);
  const cells = monthGrid(
    now.getFullYear(),
    now.getMonth(),
    settings.weekStart,
  );
  const weeks = cells.length / 7;
  const dotsOn = (date: string) =>
    [
      ...new Set(eventsOn(events, date).map((event) => colorOf(colors, event))),
    ].slice(0, MAX_DOTS);
  return (
    <div
      className={cx(
        "flex flex-col",
        fill && "min-h-0 min-w-0",
        fill && !className && "flex-1",
        className,
      )}
      style={height === null ? undefined : { height: em(height) }}
    >
      <p
        className={cx(
          "flex items-baseline gap-[0.5em] leading-tight",
          roomy ? "mb-[0.8em]" : "mb-[0.4em]",
        )}
      >
        <span
          className={cx(
            "font-bold",
            fill ? "text-[min(1.5em,11cqh)]" : "text-[1.5em]",
          )}
        >
          {now.getMonth() + 1}月
        </span>
        <span className="text-ink-3">{now.getFullYear()}</span>
      </p>
      {/* マスの大きさ（--cell）を、この枠の幅と高さから決める */}
      <div className={cx(fill && "min-h-0 flex-1 [container-type:size]")}>
        <div
          role="grid"
          aria-label={`${now.getFullYear()}年${now.getMonth() + 1}月`}
          className={cx(
            "grid grid-cols-7 text-center",
            fill
              ? "max-h-[calc((100cqw/7)*1.7*var(--weeks)+2em)] h-full text-[clamp(0.8em,calc(var(--cell)*0.5),1.4em)]"
              : "gap-y-[0.2em] text-[0.9em]",
          )}
          style={
            {
              "--weeks": weeks,
              "--cell": fill
                ? `min(100cqw / 7, 100cqh / ${weeks + 0.9})`
                : "1.85em",
              gridTemplateRows: fill
                ? `auto repeat(${weeks}, minmax(0, 1fr))`
                : undefined,
            } as CSSProperties
          }
        >
          {weekdayLabels(settings.weekStart).map((label) => (
            <span
              key={label}
              role="columnheader"
              className={cx(
                "pb-[0.3em] text-[0.8em] leading-none",
                label === "日"
                  ? "text-[#e5534b] dark:text-[#f07a73]"
                  : label === "土"
                    ? "text-[#4c7fe0] dark:text-[#6ea0ff]"
                    : "text-ink-3",
              )}
            >
              {label}
            </span>
          ))}
          {cells.map((cell) => {
            const isToday = cell.date === today;
            return (
              <span
                key={cell.date}
                role="gridcell"
                aria-current={isToday ? "date" : undefined}
                className="grid place-items-center"
              >
                <span
                  className={cx(
                    "relative grid size-[min(1.85em,var(--cell))] place-items-center rounded-full leading-none",
                    isToday
                      ? "bg-accent font-bold text-on-accent"
                      : !cell.inMonth
                        ? "text-ink-3/50"
                        : cell.weekday === 0
                          ? "text-[#e5534b] dark:text-[#f07a73]"
                          : cell.weekday === 6
                            ? "text-[#4c7fe0] dark:text-[#6ea0ff]"
                            : "",
                  )}
                >
                  {cell.day}
                  {/* 今日は、色の丸があるので点を出さない */}
                  {!isToday && (
                    <span
                      aria-hidden
                      className={cx(
                        "absolute inset-x-0 bottom-[5%] flex justify-center gap-[0.12em]",
                        !cell.inMonth && "opacity-50",
                      )}
                    >
                      {dotsOn(cell.date).map((color) => (
                        <span
                          key={color}
                          className="size-[0.24em] rounded-full"
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </span>
                  )}
                </span>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function colorOf(colors: Map<string, string>, event: CalendarEvent) {
  return colors.get(event.subscriptionId) ?? "#8a8e97";
}

// 予定の一覧。置かれた場所に入る件数だけを出し、入りきらない分は「ほか○件」にする
function EventLists({
  sections,
  colors,
  short,
  icon,
}: {
  sections: Section[];
  colors: Map<string, string>;
  // 高さが1マス
  short: boolean;
  // 最初の見出しにアイコンを付ける
  icon: boolean;
}) {
  const [ref, box] = useBoxSize<HTMLDivElement>();
  const width = box?.width ?? 0;
  const height = box?.height ?? Infinity;
  const columns = splitColumns(sections, width, short);
  const inputs = columns.map((column) =>
    column.map(({ kind, events }) => ({ kind, count: events.length })),
  );
  const sizes = pickListSizes(height, inputs);
  const columnWidth =
    (width - COLUMN_GAP * (columns.length - 1)) / columns.length;
  return (
    <div
      ref={ref}
      className="grid min-h-0 min-w-0 flex-1 overflow-hidden"
      style={{
        gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))`,
        gridTemplateRows: "minmax(0, 1fr)",
        columnGap: em(COLUMN_GAP),
      }}
    >
      {columns.map((column, i) => {
        const visible = fitSections(height, inputs[i] ?? [], sizes);
        return (
          <div
            key={column[0]?.title}
            className="flex min-w-0 flex-col"
            style={{ gap: em(sizes.sectionGap) }}
          >
            {column.map((section, j) => {
              const count = visible[j];
              const withIcon = icon && i === 0 && j === 0;
              return count === null || count === undefined ? null : (
                <EventSection
                  key={section.title}
                  section={section}
                  visible={count}
                  colors={colors}
                  sizes={sizes}
                  icon={withIcon}
                  width={columnWidth - (withIcon ? 1.5 : 0)}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

const em = (value: number) => `${value}em`;

// 見出しに、日付を長い形（12月31日(木)）で出せる幅と、件数を出せる幅
const LONG_LABEL_WIDTH = 12;
const COUNT_WIDTH = 9.5;

function EventSection({
  section,
  visible,
  colors,
  sizes,
  icon,
  width,
}: {
  section: Section;
  visible: number;
  colors: Map<string, string>;
  sizes: ListSizes;
  icon: boolean;
  // 見出しに使える幅（em）
  width: number;
}) {
  const { kind, title, date, events } = section;
  const hidden = events.length - visible;
  const label =
    date && (width < LONG_LABEL_WIDTH ? shortDayLabel(date) : dayLabel(date));
  return (
    <section className="shrink-0">
      <h3
        className="flex items-center justify-between gap-[0.5em] leading-[1.5] font-bold"
        style={{ height: em(sizes.header), marginBottom: em(sizes.headerGap) }}
      >
        <span className="flex min-w-0 items-center gap-[0.4em]">
          {icon && (
            <CalendarDays aria-hidden className="size-[1.05em] shrink-0" />
          )}
          <span className="truncate">
            {label ? `${title}・${label}` : title}
          </span>
        </span>
        {kind === "day" && width >= COUNT_WIDTH && (
          <span className="shrink-0 text-[0.85em] font-normal text-ink-3">
            {events.length}件
          </span>
        )}
      </h3>
      {events.length === 0 ? (
        <p
          className="truncate text-[0.85em] text-ink-3"
          style={{ height: em(sizes.empty / 0.85) }}
        >
          予定はありません
        </p>
      ) : (
        <>
          <ul
            className={cx(
              "grid gap-x-[0.6em]",
              // 1行のときは、時刻（日付）の幅を、一覧の中でそろえる
              sizes.singleLine
                ? "grid-cols-[auto_auto_minmax(0,1fr)]"
                : "grid-cols-[auto_minmax(0,1fr)]",
            )}
            style={{ rowGap: em(sizes.rowGap) }}
          >
            {events.slice(0, visible).map(({ event, date: on }) => (
              <li
                key={event.id}
                className="col-span-full grid grid-cols-subgrid leading-[1.5]"
                style={{ height: em(sizes.row) }}
              >
                <span
                  aria-hidden
                  className={cx(
                    "w-[0.22em] rounded-full",
                    sizes.singleLine && "my-[0.2em]",
                  )}
                  style={{ backgroundColor: colorOf(colors, event) }}
                />
                {sizes.singleLine ? (
                  <>
                    <span className="text-ink-3 tabular-nums">
                      {kind === "day"
                        ? eventShortTimeLabel(event, on)
                        : shortDayLabel(on)}
                    </span>
                    <span className="truncate">{event.title}</span>
                  </>
                ) : (
                  <span className="min-w-0">
                    <span className="block truncate">{event.title}</span>
                    <span className="block truncate text-[0.8em] text-ink-3">
                      {kind === "upcoming" && `${dayLabel(on)} `}
                      {eventTimeLabel(event, on)}
                    </span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {kind === "day" && hidden > 0 && (
            <p
              className="text-[0.8em] leading-[1.5] text-ink-3"
              style={{
                height: em(sizes.more / 0.8),
                marginTop: em(sizes.rowGap / 0.8),
              }}
            >
              ほか{hidden}件
            </p>
          )}
        </>
      )}
    </section>
  );
}

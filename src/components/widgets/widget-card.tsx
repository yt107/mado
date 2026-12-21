import { widgetSize, type WidgetSize } from "@/lib/board/sample";
import type { BoardWidget } from "@/lib/board/schema";
import type { Placement } from "@/lib/board/templates";
import { cx } from "@/lib/cx";
import { readMemoSettings, type MemoSettings } from "@/lib/widgets/memo";
import { readTodoSettings } from "@/lib/widgets/todo";
import { WIDGET_LABELS } from "@/lib/widgets/types";
import { readWeatherSettings } from "@/lib/widgets/weather";

import { CalendarWidget } from "./calendar-widget";
import { ClockWidget } from "./clock-widget";
import { CountdownWidget } from "./countdown-widget";
import { MemoWidget } from "./memo-widget";
import { NewsWidget } from "./news-widget";
import { TodoWidget } from "./todo-widget";
import { WeatherWidget } from "./weather-widget";

// メモと ToDo の背景の色（画面設計「メモの設定」の5色）。濃い色だけ、文字を明るくする
const PAPER_TONES: Record<MemoSettings["color"], string> = {
  yellow: "bg-memo text-memo-ink",
  pink: "bg-[#f2c4ce] text-[#3d2228]",
  blue: "bg-[#c7ddf2] text-[#1e2d3d]",
  green: "bg-[#cde8c7] text-[#203320]",
  dark: "bg-[#2a2f38] text-[#f3f2ee]",
};

// 天気の背景（設定の「背景」）。「天気に連動」の色は、天気のウィジェットの中で塗る
const WEATHER_TONES = {
  auto: "relative isolate bg-linear-to-b from-weather-from to-weather-to text-white",
  dark: "bg-[#1b1d22] text-[#f3f2ee]",
  light: "bg-white text-[#17181c]",
  transparent: "bg-transparent text-ink",
} as const;

const CARD_TONE = "bg-card text-ink";

// 種類ごとの色（画面設計：天気は青のグラデーション、メモと ToDo は設定の色、ほかはカード色）
function toneOf(widget: BoardWidget) {
  if (widget.type === "weather") {
    return WEATHER_TONES[readWeatherSettings(widget.settings).background];
  }
  if (widget.type === "memo") {
    return PAPER_TONES[readMemoSettings(widget.settings).color];
  }
  if (widget.type === "todo") {
    const { color } = readTodoSettings(widget.settings);
    return color === "default" ? CARD_TONE : PAPER_TONES[color];
  }
  return CARD_TONE;
}

type Props = {
  widget: BoardWidget;
  placement: Placement;
  // 表示モード。ToDo のチェックと、ニュースの見出し・Google カレンダーのリンクだけが使える
  interactive?: boolean;
};

// ボードの1マス分の枠。置く場所をグリッドで指定し、中身は種類ごとに描く（表示モード）
export function WidgetCard({ widget, placement, interactive }: Props) {
  return (
    <section
      aria-label={WIDGET_LABELS[widget.type]}
      className="min-h-0 min-w-0"
      style={gridArea(placement)}
    >
      <WidgetBody
        widget={widget}
        placement={placement}
        interactive={interactive}
      />
    </section>
  );
}

// ウィジェットの見た目（色と中身）。置く場所は決めない（編集モードと共通）
export function WidgetBody({
  widget,
  placement,
  interactive = false,
  className,
}: Props & { className?: string }) {
  const size = widgetSize(placement.w, placement.h);
  return (
    <div
      data-size={size}
      className={cx("widget size-full", toneOf(widget), className)}
    >
      <WidgetContent
        widget={widget}
        size={size}
        placement={placement}
        interactive={interactive}
      />
    </div>
  );
}

function WidgetContent({
  widget,
  size,
  placement,
  interactive,
}: {
  widget: BoardWidget;
  size: WidgetSize;
  placement: Placement;
  interactive: boolean;
}) {
  const cells = { w: placement.w, h: placement.h };
  switch (widget.type) {
    case "clock":
      return <ClockWidget settings={widget.settings} size={size} />;
    case "weather":
      return <WeatherWidget widget={widget} size={cells} />;
    case "calendar":
      return (
        <CalendarWidget
          widget={widget}
          size={cells}
          openLink={interactive}
          editing={!interactive}
        />
      );
    case "news":
      return (
        <NewsWidget widget={widget} size={cells} openLinks={interactive} />
      );
    case "todo":
      return <TodoWidget widget={widget} interactive={interactive} />;
    case "memo":
      return <MemoWidget widget={widget} />;
    case "countdown":
      return <CountdownWidget widget={widget} />;
  }
}

// グリッドの中の位置（x と y は0から数える）
export function gridArea(placement: Placement) {
  return {
    gridColumn: `${placement.x + 1} / span ${placement.w}`,
    gridRow: `${placement.y + 1} / span ${placement.h}`,
  };
}

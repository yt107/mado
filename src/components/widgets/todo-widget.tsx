"use client";

import { Check, CloudOff, ListTodo } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { api } from "@/lib/api-client";
import type { BoardWidget } from "@/lib/board/schema";
import { cx } from "@/lib/cx";
import { useSafeRefresh } from "@/lib/hooks/use-safe-refresh";
import { useSaveQueue } from "@/lib/hooks/use-save-queue";
import {
  readTodoSettings,
  visibleTodoItems,
  type TodoItem,
} from "@/lib/widgets/todo";

type Props = {
  widget: BoardWidget;
  // 表示モードでは、項目のチェックだけができる（No 27）
  interactive?: boolean;
};

// 押したあと、保存の結果が来るまでの見た目。サーバーの値が変わったら、そちらを使う
type Override = { from: boolean; to: boolean };

// 項目の文字の大きさ。「中」は、設定を足す前と同じ大きさ
const FONT_SIZES = {
  small: "text-[0.875em]",
  medium: "",
  large: "text-[1.25em]",
} as const;

export function TodoWidget({ widget, interactive = false }: Props) {
  const router = useRouter();
  const safeRefresh = useSafeRefresh();
  const settings = readTodoSettings(widget.settings);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const saver = useSaveQueue({
    onUnauthorized: useCallback(() => router.push("/login"), [router]),
    // 保存を断られたら、元に戻す
    loadServerState: useCallback(
      async () => () => {
        setOverrides({});
        void safeRefresh();
      },
      [safeRefresh],
    ),
  });

  const items: TodoItem[] = (widget.todoItems ?? []).map((item) => {
    const override = overrides[item.id];
    return override && override.from === item.isDone
      ? { ...item, isDone: override.to }
      : item;
  });
  const visible = visibleTodoItems(items, settings);
  const remaining = items.filter((item) => !item.isDone).length;
  // メモと同じ色の背景。薄い文字は、決まったグレーではなく、背景に合わせた文字を透けさせて作る
  // （グレーのままだと、端末がダークのときに、明るい背景の上で読みにくくなる）。
  // color を currentColor から作ると、Chrome では背景を変えたときに前の色が残ることがあるので、opacity にする
  const paper = settings.color !== "default";
  const muted = paper ? "opacity-75" : "text-ink-3";

  // 通信できないときも、チェックはそのままにして、つながったら保存する
  function toggle(item: TodoItem) {
    const original = widget.todoItems?.find((i) => i.id === item.id);
    if (!original) return;
    const isDone = !item.isDone;
    setOverrides((current) => ({
      ...current,
      [item.id]: { from: original.isDone, to: isDone },
    }));
    saver.run(async () => {
      const res = await api["todo-items"][":itemId"].$patch({
        param: { itemId: item.id },
        json: { isDone },
      });
      if (res.ok) {
        // ほかの端末にも同じ内容が出るよう、ボードを読み直す
        router.refresh();
      }
      return res;
    }, item.id);
  }

  const warning =
    saver.status === "offline"
      ? "未保存"
      : saver.status === "failed"
        ? "保存に失敗"
        : null;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-[0.5em]">
        <p className="flex items-center gap-[0.4em] font-bold">
          <ListTodo aria-hidden className="size-[1.05em]" />
          ToDo
        </p>
        {warning ? (
          <p
            role="status"
            className={cx(
              "flex shrink-0 items-center gap-[0.3em] rounded-[0.4em] px-[0.5em] py-[0.15em] text-[0.8em]",
              paper ? "bg-current/12" : "bg-accent/15 text-accent-ink",
            )}
          >
            <CloudOff aria-hidden className="size-[1em]" />
            {warning}
          </p>
        ) : (
          <p className={cx("text-[0.85em]", muted)}>残り{remaining}件</p>
        )}
      </div>

      {items.length === 0 ? (
        <p className={cx("mt-[0.8em] text-[0.9em]", muted)}>
          項目がまだありません
        </p>
      ) : (
        // 入りきらない項目は、下を切って見せる（1×1 は入る件数まで）
        <ul
          className={cx(
            "mt-[0.8em] flex min-h-0 flex-1 flex-col gap-[0.6em] overflow-hidden",
            FONT_SIZES[settings.fontSize],
          )}
        >
          {visible.map((item) => (
            <li key={item.id} className="shrink-0">
              {interactive ? (
                <label className="flex cursor-pointer items-center gap-[0.6em]">
                  <input
                    type="checkbox"
                    checked={item.isDone}
                    onChange={() => toggle(item)}
                    className="peer sr-only"
                  />
                  <CheckMark done={item.isDone} paper={paper} />
                  <ItemTitle item={item} paper={paper} />
                </label>
              ) : (
                <span className="flex items-center gap-[0.6em]">
                  <CheckMark done={item.isDone} paper={paper} />
                  <ItemTitle item={item} paper={paper} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Tone = { paper: boolean };

// チェックの丸。色つきの背景では、オレンジだと背景との差が小さいので、文字の色の丸とチェックにする
const CHECK_TONES = {
  card: {
    done: "border-accent bg-accent text-on-accent",
    open: "border-ink-3",
    focus: "peer-focus-visible:outline-accent",
  },
  paper: {
    done: "border-current",
    open: "border-current/60",
    focus: "peer-focus-visible:outline-current",
  },
};

function CheckMark({ done, paper }: { done: boolean } & Tone) {
  const tone = CHECK_TONES[paper ? "paper" : "card"];
  return (
    <span
      aria-hidden
      className={cx(
        "grid size-[1.25em] shrink-0 place-items-center rounded-full border-[0.12em] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2",
        tone.focus,
        done ? tone.done : tone.open,
      )}
    >
      {done && <Check className="size-[0.8em]" strokeWidth={3} />}
    </span>
  );
}

function ItemTitle({ item, paper }: { item: TodoItem } & Tone) {
  return (
    <span
      className={cx(
        "truncate",
        item.isDone && (paper ? "opacity-60" : "text-ink-3"),
      )}
    >
      {item.title}
    </span>
  );
}

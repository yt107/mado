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
            className="flex shrink-0 items-center gap-[0.3em] rounded-[0.4em] bg-accent/15 px-[0.5em] py-[0.15em] text-[0.8em] text-accent-ink"
          >
            <CloudOff aria-hidden className="size-[1em]" />
            {warning}
          </p>
        ) : (
          <p className="text-[0.85em] text-ink-3">残り{remaining}件</p>
        )}
      </div>

      {items.length === 0 ? (
        <p className="mt-[0.8em] text-[0.9em] text-ink-3">
          項目がまだありません
        </p>
      ) : (
        // 入りきらない項目は、下を切って見せる（1×1 は入る件数まで）
        <ul className="mt-[0.8em] flex min-h-0 flex-1 flex-col gap-[0.6em] overflow-hidden">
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
                  <CheckMark done={item.isDone} />
                  <ItemTitle item={item} />
                </label>
              ) : (
                <span className="flex items-center gap-[0.6em]">
                  <CheckMark done={item.isDone} />
                  <ItemTitle item={item} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CheckMark({ done }: { done: boolean }) {
  return (
    <span
      aria-hidden
      className={cx(
        "grid size-[1.25em] shrink-0 place-items-center rounded-full border-[0.12em] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
        done ? "border-accent bg-accent text-on-accent" : "border-ink-3",
      )}
    >
      {done && <Check className="size-[0.8em]" strokeWidth={3} />}
    </span>
  );
}

function ItemTitle({ item }: { item: TodoItem }) {
  return (
    <span className={cx("truncate", item.isDone && "text-ink-3")}>
      {item.title}
    </span>
  );
}

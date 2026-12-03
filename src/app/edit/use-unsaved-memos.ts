"use client";

import { useCallback, useRef } from "react";

import type { BoardWidget } from "@/lib/board/schema";
import {
  readMemoDrafts,
  removeMemoDraft,
  saveMemoDraft,
} from "@/lib/memo-drafts";

// 各メモの、サーバーに保存されている本文の更新日時（まだ一度も保存していないメモは null）
function serverBasesOf(widgets: BoardWidget[]) {
  return new Map(
    widgets
      .filter((widget) => widget.type === "memo")
      .map((widget) => [widget.id, widget.memo?.updatedAt ?? null] as const),
  );
}

// まだ保存できていないメモの本文（ウィジェットの ID ごと）を覚えておく。
// 画面をサーバーの状態に戻すときも、打った文字を消さないため。
// この端末のブラウザにも下書きとして残し、保存できる前に画面を閉じても、次に開いたときに戻せるようにする
export function useUnsavedMemos(userId: string, initialWidgets: BoardWidget[]) {
  const bodies = useRef(new Map<string, string>());
  // 打っている本文が、どの保存（サーバーの更新日時）をもとにしているか。
  // 下書きと一緒に残し、次に開いたときに、ほかの端末でメモが変わったかを見分ける
  const bases = useRef(serverBasesOf(initialWidgets));

  const writeDraft = useCallback(
    (widgetId: string, body: string) => {
      saveMemoDraft(userId, widgetId, {
        body,
        baseUpdatedAt: bases.current.get(widgetId) ?? null,
        savedAt: new Date().toISOString(),
      });
    },
    [userId],
  );

  const keep = useCallback(
    (widgetId: string, body: string) => {
      bodies.current.set(widgetId, body);
      writeDraft(widgetId, body);
    },
    [writeDraft],
  );

  // 保存できたら忘れる。保存しているあいだに続きを打っていたら、まだ残す
  // （その続きは、今の保存をもとにしたものになる）
  const markSaved = useCallback(
    (widgetId: string, body: string, updatedAt: string) => {
      bases.current.set(widgetId, updatedAt);
      const latest = bodies.current.get(widgetId);
      if (latest === body) {
        bodies.current.delete(widgetId);
        removeMemoDraft(userId, widgetId);
      } else if (latest !== undefined) {
        writeDraft(widgetId, latest);
      }
    },
    [userId, writeDraft],
  );

  // サーバーから読んだウィジェットに、まだ保存できていない本文を重ねる
  const applyTo = useCallback((widgets: BoardWidget[]) => {
    for (const [widgetId, base] of serverBasesOf(widgets)) {
      if (!bodies.current.has(widgetId)) bases.current.set(widgetId, base);
    }
    return widgets.map((widget) => {
      const body = bodies.current.get(widget.id);
      return body === undefined
        ? widget
        : { ...widget, memo: { body, updatedAt: new Date().toISOString() } };
    });
  }, []);

  const hasAny = useCallback(() => bodies.current.size > 0, []);

  // 前に開いたときに、保存できないまま残った下書き
  const readStored = useCallback(() => readMemoDrafts(userId), [userId]);

  // 残っていた下書きを使わないときに消す
  const dropStored = useCallback(
    (widgetId: string) => removeMemoDraft(userId, widgetId),
    [userId],
  );

  return { keep, markSaved, applyTo, hasAny, readStored, dropStored };
}

"use client";

import { useCallback, useRef } from "react";

import type { BoardWidget } from "@/lib/board/schema";

// まだ保存できていないメモの本文（ウィジェットの ID ごと）を覚えておく。
// 画面をサーバーの状態に戻すときも、打った文字を消さないため
export function useUnsavedMemos() {
  const bodies = useRef(new Map<string, string>());

  const keep = useCallback((widgetId: string, body: string) => {
    bodies.current.set(widgetId, body);
  }, []);

  // 保存できたら忘れる。保存しているあいだに続きを打っていたら、まだ残す
  const markSaved = useCallback((widgetId: string, body: string) => {
    if (bodies.current.get(widgetId) === body) {
      bodies.current.delete(widgetId);
    }
  }, []);

  // サーバーから読んだウィジェットに、まだ保存できていない本文を重ねる
  const applyTo = useCallback(
    (widgets: BoardWidget[]) =>
      widgets.map((widget) => {
        const body = bodies.current.get(widget.id);
        return body === undefined
          ? widget
          : { ...widget, memo: { body, updatedAt: new Date().toISOString() } };
      }),
    [],
  );

  const hasAny = useCallback(() => bodies.current.size > 0, []);

  return { keep, markSaved, applyTo, hasAny };
}

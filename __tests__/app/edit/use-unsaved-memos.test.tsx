import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

import { useUnsavedMemos } from "@/app/edit/use-unsaved-memos";
import type { BoardWidget } from "@/lib/board/schema";

afterEach(cleanup);

const memo: BoardWidget = {
  id: "memo_1",
  type: "memo",
  settings: {},
  placements: [],
  memo: { body: "サーバーの本文", updatedAt: "2026-12-01T00:00:00.000Z" },
};
const clock: BoardWidget = {
  id: "clock_1",
  type: "clock",
  settings: {},
  placements: [],
};

describe("useUnsavedMemos", () => {
  test("画面をサーバーの状態に戻しても、まだ保存できていない本文は残す", () => {
    const { result } = renderHook(() => useUnsavedMemos());
    result.current.keep("memo_1", "打った本文");
    const [restored, other] = result.current.applyTo([memo, clock]);
    expect(restored?.memo?.body).toBe("打った本文");
    expect(other).toBe(clock);
    expect(result.current.hasAny()).toBe(true);
  });

  test("保存できた本文は、残さない", () => {
    const { result } = renderHook(() => useUnsavedMemos());
    result.current.keep("memo_1", "打った本文");
    result.current.markSaved("memo_1", "打った本文");
    expect(result.current.applyTo([memo])).toEqual([memo]);
    expect(result.current.hasAny()).toBe(false);
  });

  test("保存しているあいだに続きを打ったら、続きを残す", () => {
    const { result } = renderHook(() => useUnsavedMemos());
    result.current.keep("memo_1", "打った");
    result.current.keep("memo_1", "打った本文");
    result.current.markSaved("memo_1", "打った");
    expect(result.current.applyTo([memo])[0]?.memo?.body).toBe("打った本文");
  });
});

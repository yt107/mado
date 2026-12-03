import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

import { useUnsavedMemos } from "@/app/edit/use-unsaved-memos";
import type { BoardWidget } from "@/lib/board/schema";
import { readMemoDrafts, saveMemoDraft } from "@/lib/memo-drafts";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const SERVER_UPDATED_AT = "2026-12-01T00:00:00.000Z";

const memo: BoardWidget = {
  id: "memo_1",
  type: "memo",
  settings: {},
  placements: [],
  memo: { body: "サーバーの本文", updatedAt: SERVER_UPDATED_AT },
};
const clock: BoardWidget = {
  id: "clock_1",
  type: "clock",
  settings: {},
  placements: [],
};

function setup(widgets: BoardWidget[] = [memo, clock]) {
  return renderHook(() => useUnsavedMemos("user_1", widgets)).result;
}

describe("useUnsavedMemos", () => {
  test("画面をサーバーの状態に戻しても、まだ保存できていない本文は残す", () => {
    const result = setup();
    result.current.keep("memo_1", "打った本文");
    const [restored, other] = result.current.applyTo([memo, clock]);
    expect(restored?.memo?.body).toBe("打った本文");
    expect(other).toBe(clock);
    expect(result.current.hasAny()).toBe(true);
  });

  test("保存できた本文は、残さない", () => {
    const result = setup();
    result.current.keep("memo_1", "打った本文");
    result.current.markSaved(
      "memo_1",
      "打った本文",
      "2026-12-01T00:01:00.000Z",
    );
    expect(result.current.applyTo([memo])).toEqual([memo]);
    expect(result.current.hasAny()).toBe(false);
  });

  test("保存しているあいだに続きを打ったら、続きを残す", () => {
    const result = setup();
    result.current.keep("memo_1", "打った");
    result.current.keep("memo_1", "打った本文");
    result.current.markSaved("memo_1", "打った", "2026-12-01T00:01:00.000Z");
    expect(result.current.applyTo([memo])[0]?.memo?.body).toBe("打った本文");
  });
});

describe("useUnsavedMemos の下書き（この端末のブラウザに残す分）", () => {
  test("打った本文を、もとにしたサーバーの更新日時と一緒に残す", () => {
    const result = setup();
    result.current.keep("memo_1", "打った本文");
    expect(readMemoDrafts("user_1").get("memo_1")).toMatchObject({
      body: "打った本文",
      baseUpdatedAt: SERVER_UPDATED_AT,
    });
  });

  test("まだ一度も保存していないメモは、もとにした日時を null で残す", () => {
    const result = setup([{ ...memo, memo: null }]);
    result.current.keep("memo_1", "はじめて");
    expect(readMemoDrafts("user_1").get("memo_1")?.baseUpdatedAt).toBeNull();
  });

  test("保存できたら、下書きを消す", () => {
    const result = setup();
    result.current.keep("memo_1", "打った本文");
    result.current.markSaved(
      "memo_1",
      "打った本文",
      "2026-12-01T00:01:00.000Z",
    );
    expect(readMemoDrafts("user_1").size).toBe(0);
  });

  test("保存しているあいだに続きを打ったら、続きを、今の保存をもとにした下書きとして残す", () => {
    const result = setup();
    result.current.keep("memo_1", "打った");
    result.current.keep("memo_1", "打った本文");
    result.current.markSaved("memo_1", "打った", "2026-12-01T00:01:00.000Z");
    expect(readMemoDrafts("user_1").get("memo_1")).toMatchObject({
      body: "打った本文",
      baseUpdatedAt: "2026-12-01T00:01:00.000Z",
    });
  });

  test("サーバーから読み直したら、そのあとに打つ本文は、新しい保存をもとにする", () => {
    const result = setup();
    result.current.applyTo([
      {
        ...memo,
        memo: { body: "ほかの端末", updatedAt: "2026-12-01T00:09:00.000Z" },
      },
    ]);
    result.current.keep("memo_1", "続き");
    expect(readMemoDrafts("user_1").get("memo_1")?.baseUpdatedAt).toBe(
      "2026-12-01T00:09:00.000Z",
    );
  });

  test("前に残った下書きを読み、使わないものは消せる", () => {
    saveMemoDraft("user_1", "memo_1", {
      body: "前に打った本文",
      baseUpdatedAt: SERVER_UPDATED_AT,
      savedAt: "2026-11-30T00:00:00.000Z",
    });
    const result = setup();
    expect(result.current.readStored().get("memo_1")?.body).toBe(
      "前に打った本文",
    );
    result.current.dropStored("memo_1");
    expect(result.current.readStored().size).toBe(0);
  });
});

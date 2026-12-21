import { describe, expect, test } from "vitest";

import {
  createBoardReloadGuard,
  createPendingCalendarChanges,
} from "@/lib/board/sync-guard";
import type { CalendarSubscription } from "@/lib/widgets/calendar";

function makeSub(
  id: string,
  name: string,
  color: CalendarSubscription["color"] = "blue",
): CalendarSubscription {
  return {
    id,
    source: "google",
    googleCalendarId: `${id}@example.com`,
    name,
    color,
    visible: true,
    lastFetchedAt: null,
    lastError: null,
  };
}

describe("createBoardReloadGuard", () => {
  test("キュー外の更新がなければ、開始した GET の結果をそのまま反映できる", () => {
    const guard = createBoardReloadGuard();
    const token = guard.beginReload();
    expect(guard.canApplyReload(token)).toBe(true);
  });

  test("GET の途中で購読の登録が始まり完了したときは、古い GET の反映を拒否する", () => {
    const guard = createBoardReloadGuard();
    const staleToken = guard.beginReload();

    // GET が戻ってくる前に POST が走って完了した
    guard.beginExternalMutation();
    expect(guard.canApplyReload(staleToken)).toBe(false);
    guard.endExternalMutation();
    guard.markExternalMutation();

    // 遅延して届いた古い GET は反映できない
    expect(guard.canApplyReload(staleToken)).toBe(false);

    // 登録後にやり直した新しい GET は反映できる
    const freshToken = guard.beginReload();
    expect(guard.canApplyReload(freshToken)).toBe(true);
  });

  test("キュー外の更新が進行中のあいだは waitForIdle が待機し、終了後に解決する", async () => {
    const guard = createBoardReloadGuard();
    guard.beginExternalMutation();
    expect(guard.beginReload()).toBe(-1);
    expect(guard.canApplyReload(-1)).toBe(false);

    let resumed = false;
    const waiting = guard.waitForIdle().then(() => {
      resumed = true;
    });

    await Promise.resolve();
    expect(resumed).toBe(false);

    guard.endExternalMutation();
    await waiting;
    expect(resumed).toBe(true);

    const token = guard.beginReload();
    expect(guard.canApplyReload(token)).toBe(true);
  });

  test("複数のキュー外更新が重なっても、すべて終わるまで idle にならない", async () => {
    const guard = createBoardReloadGuard();
    guard.beginExternalMutation();
    guard.beginExternalMutation();

    let resumed = false;
    const waiting = guard.waitForIdle().then(() => {
      resumed = true;
    });

    guard.endExternalMutation();
    await Promise.resolve();
    expect(resumed).toBe(false);

    guard.endExternalMutation();
    await waiting;
    expect(resumed).toBe(true);
  });
});

describe("createPendingCalendarChanges", () => {
  test("保存待ちの削除は、古い GET の結果から外されたまま維持される", () => {
    const pending = createPendingCalendarChanges();
    const seq = pending.recordDelete("sub-1");

    const applied = pending.apply([
      makeSub("sub-1", "仕事"),
      makeSub("sub-2", "祝日"),
    ]);
    expect(applied.map((s) => s.id)).toEqual(["sub-2"]);

    pending.settleDelete("sub-1", seq);
    expect(
      pending
        .apply([makeSub("sub-1", "仕事"), makeSub("sub-2", "祝日")])
        .map((s) => s.id),
    ).toEqual(["sub-1", "sub-2"]);
  });

  test("保存待ちの名前・色の変更はマージして維持され、古い連番の完了では消えない", () => {
    const pending = createPendingCalendarChanges();
    const seq1 = pending.recordPatch("sub-1", { name: "仕事（変更後）" });
    const seq2 = pending.recordPatch("sub-1", { color: "red" });

    // 先の PATCH が終わっても、後の変更が残っている間は上書きを維持する
    pending.settlePatch("sub-1", seq1);
    const applied = pending.apply([makeSub("sub-1", "仕事", "blue")]);
    expect(applied[0]?.name).toBe("仕事（変更後）");
    expect(applied[0]?.color).toBe("red");

    // 最新の PATCH が終わると解除される
    pending.settlePatch("sub-1", seq2);
    const afterSettle = pending.apply([makeSub("sub-1", "仕事", "blue")]);
    expect(afterSettle[0]?.name).toBe("仕事");
    expect(afterSettle[0]?.color).toBe("blue");
  });

  test("clear ですべての保存待ち変更を破棄できる", () => {
    const pending = createPendingCalendarChanges();
    pending.recordPatch("sub-1", { name: "変更後" });
    pending.recordDelete("sub-2");
    pending.clear();

    const applied = pending.apply([
      makeSub("sub-1", "元"),
      makeSub("sub-2", "残る"),
    ]);
    expect(applied.map((s) => `${s.id}:${s.name}`)).toEqual([
      "sub-1:元",
      "sub-2:残る",
    ]);
  });
});

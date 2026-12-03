import { afterEach, describe, expect, test, vi } from "vitest";

import {
  clearMemoDrafts,
  decideMemoDraft,
  readMemoDrafts,
  removeMemoDraft,
  saveMemoDraft,
  type MemoDraft,
} from "@/lib/memo-drafts";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const draft: MemoDraft = {
  body: "打った本文",
  baseUpdatedAt: "2026-12-01T00:00:00.000Z",
  savedAt: "2026-12-01T00:05:00.000Z",
};

describe("メモの下書きの読み書き", () => {
  test("ユーザーごとに残し、自分の分だけを読む", () => {
    saveMemoDraft("user_a", "memo_1", draft);
    saveMemoDraft("user_b", "memo_2", { ...draft, body: "ほかの人の本文" });

    expect([...readMemoDrafts("user_a")]).toEqual([["memo_1", draft]]);
  });

  test("消したら、読めなくなる", () => {
    saveMemoDraft("user_a", "memo_1", draft);
    removeMemoDraft("user_a", "memo_1");

    expect(readMemoDrafts("user_a").size).toBe(0);
  });

  test("壊れた下書きは、読まずに消す", () => {
    localStorage.setItem("mado:memo-draft:user_a:memo_1", "{壊れた");
    localStorage.setItem(
      "mado:memo-draft:user_a:memo_2",
      JSON.stringify({ body: 1 }),
    );
    localStorage.setItem(
      "mado:memo-draft:user_a:memo_3",
      JSON.stringify({ ...draft, body: "あ".repeat(501) }),
    );

    expect(readMemoDrafts("user_a").size).toBe(0);
    expect(localStorage.length).toBe(0);
  });

  test("ログアウトや退会では、ほかのユーザーの分も含めて、下書きだけを消す", () => {
    saveMemoDraft("user_a", "memo_1", draft);
    saveMemoDraft("user_b", "memo_2", draft);
    localStorage.setItem("mado:display-target", "tablet");

    clearMemoDrafts();

    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem("mado:display-target")).toBe("tablet");
  });

  test("ブラウザの設定などで残せないときは、false を返し、例外を出さない", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError");
    });
    vi.spyOn(Storage.prototype, "key").mockImplementation(() => {
      throw new DOMException("SecurityError");
    });

    expect(saveMemoDraft("user_a", "memo_1", draft)).toBe(false);
    expect(readMemoDrafts("user_a").size).toBe(0);
    expect(() => clearMemoDrafts()).not.toThrow();
  });
});

describe("decideMemoDraft", () => {
  const server = {
    body: "サーバーの本文",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  test("サーバーと同じ本文なら、消す（もう保存できている）", () => {
    expect(
      decideMemoDraft(draft, {
        body: "打った本文",
        updatedAt: "2026-12-01T00:06:00.000Z",
      }),
    ).toBe("discard");
  });

  test("打ち始めてからサーバーのメモが変わっていなければ、戻して送る", () => {
    expect(decideMemoDraft(draft, server)).toBe("restore");
  });

  test("ほかの端末でメモが変わっていたら、どちらを使うか聞く", () => {
    expect(
      decideMemoDraft(draft, {
        ...server,
        updatedAt: "2026-12-01T00:03:00.000Z",
      }),
    ).toBe("ask");
  });

  test("まだ一度も保存していないメモは、サーバーの本文を空として比べる", () => {
    const first = { ...draft, baseUpdatedAt: null };
    expect(decideMemoDraft(first, null)).toBe("restore");
    expect(decideMemoDraft({ ...first, body: "" }, null)).toBe("discard");
    expect(decideMemoDraft(first, server)).toBe("ask");
  });
});

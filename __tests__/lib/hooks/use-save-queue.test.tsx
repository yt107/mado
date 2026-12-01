import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { useSaveQueue } from "@/lib/hooks/use-save-queue";

const ok = { ok: true, status: 200 };
const serverError = { ok: false, status: 500 };
const networkError = () => new TypeError("Failed to fetch");

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup() {
  const onUnauthorized = vi.fn();
  const apply = vi.fn();
  const loadServerState = vi.fn(async () => apply);
  const { result } = renderHook(() =>
    useSaveQueue({ onUnauthorized, loadServerState }),
  );
  return {
    onUnauthorized,
    apply,
    loadServerState,
    run: (send: Parameters<typeof result.current.run>[0], key?: string) =>
      act(async () => result.current.run(send, key)),
    status: () => result.current.status,
  };
}

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

// 応答を返す時を、テストから決められる保存
function controlled() {
  const { promise, resolve, reject } = Promise.withResolvers<typeof ok>();
  return { send: vi.fn(() => promise), resolve, reject };
}

describe("useSaveQueue", () => {
  test("操作した順に、1つずつ送る", async () => {
    const queue = setup();
    const first = controlled();
    const second = vi.fn(async () => ok);
    await queue.run(first.send);
    await queue.run(second);
    expect(second).not.toHaveBeenCalled();
    expect(queue.status()).toBe("saving");

    await act(async () => first.resolve(ok));
    expect(second).toHaveBeenCalledTimes(1);
    expect(queue.status()).toBe("saved");
  });

  test("通信できないときは、画面を戻さずに待ち、つながったら送る", async () => {
    const queue = setup();
    const save = vi
      .fn(async () => ok)
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError());
    await queue.run(save);
    expect(queue.status()).toBe("offline");

    await wait(1000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(queue.status()).toBe("offline");

    await wait(2000);
    expect(save).toHaveBeenCalledTimes(3);
    expect(queue.status()).toBe("saved");
    expect(queue.loadServerState).not.toHaveBeenCalled();
  });

  test("ネットワークにつながったら、待たずにすぐ送る", async () => {
    const queue = setup();
    const save = vi.fn(async () => ok).mockRejectedValueOnce(networkError());
    await queue.run(save);
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(queue.status()).toBe("saved");
  });

  test("通信できないあいだの操作も、つながったら順に送る", async () => {
    const queue = setup();
    const sent: string[] = [];
    let online = false;
    const save = (name: string) => async () => {
      if (!online) throw networkError();
      sent.push(name);
      return ok;
    };
    await queue.run(save("移動"));
    await queue.run(save("設定"));
    await wait(10_000);
    expect(sent).toEqual([]);

    online = true;
    await wait(30_000);
    expect(sent).toEqual(["移動", "設定"]);
    expect(queue.status()).toBe("saved");
  });

  test("同じ key の保存は、まだ送っていなければ、新しいものだけを送る", async () => {
    const queue = setup();
    const sent: string[] = [];
    let online = false;
    const save = (body: string) => async () => {
      if (!online) throw networkError();
      sent.push(body);
      return ok;
    };
    await queue.run(save("牛"), "memo:1");
    await queue.run(save("牛乳"), "memo:1");
    await queue.run(save("別のメモ"), "memo:2");
    await queue.run(save("牛乳と卵"), "memo:1");

    online = true;
    await wait(1000);
    expect(sent).toEqual(["別のメモ", "牛乳と卵"]);
  });

  test("送っている途中の保存は、同じ key の保存が来ても取り消さない", async () => {
    const queue = setup();
    const first = controlled();
    const second = vi.fn(async () => ok);
    await queue.run(first.send, "memo:1");
    await queue.run(second, "memo:1");
    await act(async () => first.resolve(ok));
    expect(first.send).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  test("サーバーのエラーは、送り直す", async () => {
    const queue = setup();
    const save = vi.fn(async () => ok).mockResolvedValueOnce(serverError);
    await queue.run(save);
    expect(queue.status()).toBe("saving");

    await wait(1000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(queue.status()).toBe("saved");
    expect(queue.loadServerState).not.toHaveBeenCalled();
  });

  test("サーバーのエラーが続いたらあきらめ、次の保存を送ってから、画面を戻す", async () => {
    const queue = setup();
    const order: string[] = [];
    const broken = vi.fn(async () => serverError);
    queue.loadServerState.mockImplementation(async () => {
      order.push("読み直し");
      return queue.apply;
    });
    await queue.run(broken);
    await queue.run(async () => {
      order.push("次の保存");
      return ok;
    });
    await wait(60_000);
    expect(broken).toHaveBeenCalledTimes(6);
    expect(order).toEqual(["次の保存", "読み直し"]);
    expect(queue.apply).toHaveBeenCalledTimes(1);
    expect(queue.status()).toBe("failed");
  });

  test("断られた保存は送り直さず、画面をサーバーの状態に戻す", async () => {
    const queue = setup();
    const save = vi.fn(async () => ({ ok: false, status: 409 }));
    await queue.run(save);
    await wait(60_000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(queue.apply).toHaveBeenCalledTimes(1);
    expect(queue.status()).toBe("failed");

    // 次の保存がうまくいけば、失敗の表示を消す
    await queue.run(async () => ok);
    expect(queue.status()).toBe("saved");
  });

  test("読み直しに失敗しても止まらず、次の保存も送る", async () => {
    const queue = setup();
    queue.loadServerState.mockRejectedValueOnce(networkError());
    await queue.run(async () => ({ ok: false, status: 409 }));
    expect(queue.status()).toBe("offline");

    const next = vi.fn(async () => ok);
    await queue.run(next);
    await wait(1000);
    expect(next).toHaveBeenCalledTimes(1);
    expect(queue.apply).toHaveBeenCalledTimes(1);
  });

  test("読み直しているあいだの操作は、読み直した内容で消さない", async () => {
    const queue = setup();
    const { promise, resolve } = Promise.withResolvers<() => void>();
    queue.loadServerState.mockImplementationOnce(() => promise as never);
    await queue.run(async () => ({ ok: false, status: 409 }));

    const next = vi.fn(async () => ok);
    await queue.run(next);
    const outdated = vi.fn();
    await act(async () => resolve(outdated));
    expect(outdated).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(queue.apply).toHaveBeenCalledTimes(1);
  });

  test("ログインが切れていたら、残りを送らずに知らせる", async () => {
    const queue = setup();
    const first = controlled();
    const next = vi.fn(async () => ok);
    await queue.run(first.send);
    await queue.run(next);
    await act(async () => first.resolve({ ok: false, status: 401 }));
    expect(queue.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
    expect(queue.loadServerState).not.toHaveBeenCalled();
  });
});

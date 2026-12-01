import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { useSafeRefresh } from "@/lib/hooks/use-safe-refresh";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), getMe: vi.fn() }));
vi.mock("next/navigation", () => {
  const router = { refresh: mocks.refresh };
  return { useRouter: () => router };
});
vi.mock("@/lib/api-client", () => ({ api: { me: { $get: mocks.getMe } } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useSafeRefresh", () => {
  test.each([
    ["サーバーに届けば、読み直す", 200],
    ["ログインが切れていたら、読み直してログインの画面に移る", 401],
  ])("%s", async (_, status) => {
    mocks.getMe.mockResolvedValue({ status });
    const { result } = renderHook(() => useSafeRefresh());
    await result.current();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  test("通信できなければ、読み直さない（今の画面を残す）", async () => {
    mocks.getMe.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useSafeRefresh());
    await result.current();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  test("サーバーのエラーなら、読み直さない", async () => {
    mocks.getMe.mockResolvedValue({ status: 503 });
    const { result } = renderHook(() => useSafeRefresh());
    await result.current();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

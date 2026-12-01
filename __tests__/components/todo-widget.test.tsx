import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { TodoWidget } from "@/components/widgets/todo-widget";
import type { BoardWidget } from "@/lib/board/schema";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  patch: vi.fn(),
  getMe: vi.fn(),
}));
vi.mock("next/navigation", () => {
  const router = { push: mocks.push, refresh: mocks.refresh };
  return { useRouter: () => router };
});
vi.mock("@/lib/api-client", () => ({
  api: {
    me: { $get: mocks.getMe },
    "todo-items": { ":itemId": { $patch: mocks.patch } },
  },
}));

const widget: BoardWidget = {
  id: "widget_1",
  type: "todo",
  settings: {},
  placements: [],
  todoItems: [{ id: "item_1", title: "牛乳", isDone: false, sortOrder: 0 }],
};

beforeEach(() => {
  vi.useFakeTimers();
  mocks.getMe.mockResolvedValue({ status: 200 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const checkbox = () => screen.getByRole("checkbox", { name: "牛乳" });
const check = () => act(async () => void fireEvent.click(checkbox()));

describe("TodoWidget（表示モード）", () => {
  test("チェックすると保存し、ボードを読み直す", async () => {
    mocks.patch.mockResolvedValue({ ok: true, status: 200 });
    render(<TodoWidget widget={widget} interactive />);
    await check();
    expect(mocks.patch).toHaveBeenCalledWith({
      param: { itemId: "item_1" },
      json: { isDone: true },
    });
    expect(checkbox()).toHaveProperty("checked", true);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  test("通信できないときは、チェックを残して未保存と知らせ、つながったら保存する", async () => {
    mocks.patch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mocks.patch.mockResolvedValue({ ok: true, status: 200 });
    render(<TodoWidget widget={widget} interactive />);
    await check();
    expect(checkbox()).toHaveProperty("checked", true);
    expect(screen.getByRole("status").textContent).toBe("未保存");
    expect(mocks.refresh).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(mocks.patch).toHaveBeenCalledTimes(2);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("残り0件")).toBeTruthy();
  });

  test("断られたら、元に戻して失敗と知らせる", async () => {
    mocks.patch.mockResolvedValue({ ok: false, status: 404 });
    render(<TodoWidget widget={widget} interactive />);
    await check();
    expect(checkbox()).toHaveProperty("checked", false);
    expect(screen.getByRole("status").textContent).toBe("保存に失敗");
  });

  test("ログインが切れていたら、ログインの画面に移る", async () => {
    mocks.patch.mockResolvedValue({ ok: false, status: 401 });
    render(<TodoWidget widget={widget} interactive />);
    await check();
    expect(mocks.push).toHaveBeenCalledWith("/login");
  });
});

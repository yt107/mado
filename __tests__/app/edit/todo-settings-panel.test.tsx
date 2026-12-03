import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { TodoSettingsPanel } from "@/app/edit/todo-settings-panel";

afterEach(() => {
  cleanup();
});

function renderPanel(settings: Record<string, unknown> = {}) {
  const onSettingsChange = vi.fn();
  render(
    <TodoSettingsPanel
      settings={settings}
      items={[]}
      sizeLabel="2×2"
      onSettingsChange={onSettingsChange}
      onAdd={vi.fn()}
      onUpdate={vi.fn()}
      onDelete={vi.fn()}
      onMove={vi.fn()}
      onAnnounce={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  return onSettingsChange;
}

describe("TodoSettingsPanel の見た目の設定", () => {
  test("今までの設定では、文字は「中」、背景は「標準」を選んでいる", () => {
    renderPanel({ showCompleted: true });
    expect(screen.getByRole("radio", { name: "中" })).toHaveProperty(
      "checked",
      true,
    );
    expect(screen.getByRole("radio", { name: "標準" })).toHaveProperty(
      "checked",
      true,
    );
    // 背景は、標準とメモと同じ5色
    const colors = screen.getByRole("group", { name: "背景" });
    expect(
      [...colors.querySelectorAll("input")].map((input) =>
        input.getAttribute("aria-label"),
      ),
    ).toEqual(["標準", "黄色", "ピンク", "水色", "緑", "黒"]);
  });

  test("選んだ文字の大きさと背景を、ほかの設定を残したまま渡す", () => {
    const onSettingsChange = renderPanel({ showCompleted: false });

    fireEvent.click(screen.getByRole("radio", { name: "大" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      showCompleted: false,
      completedToBottom: false,
      fontSize: "large",
      color: "default",
    });

    fireEvent.click(screen.getByRole("radio", { name: "緑" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      showCompleted: false,
      completedToBottom: false,
      fontSize: "medium",
      color: "green",
    });
  });
});

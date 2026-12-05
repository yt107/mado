import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { GoogleSignInButton } from "@/app/login/google-sign-in-button";

// Google のログインを始める呼び出しを、偽物に差し替える
const mocks = vi.hoisted(() => ({ social: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: { social: mocks.social } },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("「Google で続行」のボタン", () => {
  test("押すと、アカウントの選択画面を出すように頼んで、Google のログインを始める", async () => {
    mocks.social.mockResolvedValue({ error: null });
    render(<GoogleSignInButton />);

    fireEvent.click(screen.getByRole("button", { name: "Google で続行" }));

    expect(mocks.social).toHaveBeenCalledWith({
      provider: "google",
      callbackURL: "/",
      errorCallbackURL: "/login",
      // ログアウトしたあと、別のアカウントでログインし直せるように
      additionalParams: { prompt: "select_account" },
    });
    // Google の画面へ移るまでは、2回押せない
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Google で続行" })
        .disabled,
    ).toBe(true);
  });

  test("始められなかったときは、もう一度押せる", async () => {
    mocks.social.mockResolvedValue({ error: { message: "failed" } });
    render(<GoogleSignInButton />);

    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Google で続行",
    });
    fireEvent.click(button);

    await vi.waitFor(() => expect(button.disabled).toBe(false));
  });
});

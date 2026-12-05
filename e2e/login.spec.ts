import { expect, test } from "@playwright/test";

// ログインしていない人が開いたとき（03 の No 1、3）
test.use({ storageState: { cookies: [], origins: [] } });

test("ログインしていないと、ログイン画面に移り、規約の案内が出る", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "ログイン" }),
  ).toBeVisible();
  // 押すと、利用規約に同意したとみなす。そのことを、ボタンの説明として読み上げる
  const signIn = page.getByRole("button", { name: "Google で続行" });
  await expect(signIn).toBeVisible();
  await expect(signIn).toHaveAccessibleDescription(
    "続行すると、利用規約に同意し、プライバシーポリシーを確認したものとみなします。",
  );
  // 案内の中のリンク（下のフッターにも同じ名前のリンクがある）
  const notice = page.getByText(/^続行すると、/);
  await expect(notice.getByRole("link", { name: "利用規約" })).toHaveAttribute(
    "href",
    "/terms",
  );
  await expect(
    notice.getByRole("link", { name: "プライバシーポリシー" }),
  ).toHaveAttribute("href", "/privacy");
});

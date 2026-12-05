import { expect, test, type Page } from "@playwright/test";

// ログインしてからの主な流れ。テンプレートでボードを作り、編集モードで直し、
// 表示モードで ToDo にチェックを付けて、読み直しても残っていることを確かめる（docs/flowcharts.md の図1）

// 天気は、ブラウザから Open-Meteo を読みに行く。外のサービスに左右されないよう、通信を止める
// （このテストでは天気は見ない。止めると、天気のウィジェットは「読み込めませんでした」になる）
test.beforeEach(async ({ page }) => {
  await page.route(/open-meteo\.com/, (route) => route.abort());
});

// API の答えを待つ（保存が済んでから次へ進む）
function waitForApi(page: Page, method: string, path: RegExp) {
  return page.waitForResponse(
    (res) =>
      res.request().method() === method &&
      path.test(new URL(res.url()).pathname),
  );
}

test("テンプレートでボードを作り、編集し、表示モードで ToDo にチェックを付ける", async ({
  page,
}) => {
  // ボードがまだないので、テンプレートの選択に移る（03 の No 7）
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByRole("radio", { name: /ベーシック/ }).check();
  await page.getByRole("button", { name: "次へ（天気の地域）" }).click();

  // 天気の地域（No 8）。初めから東京が選ばれているので、そのまま作る
  await expect(
    page.getByRole("heading", { level: 1, name: "天気の地域" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "ダッシュボードを作成" }).click();

  // 表示モードで開く（No 24）。マウスを動かすと出る操作バーから、編集に戻る（No 26）
  await expect(page).toHaveURL(/\/$/);
  await page.mouse.move(640, 360);
  await page.getByRole("link", { name: "編集に戻る" }).click();
  await expect(page).toHaveURL(/\/edit$/);

  // カウントダウンを外す（No 13）。外したら、すぐに保存する（No 15）
  const countdown = page.getByRole("button", { name: /^カウントダウン、/ });
  await countdown.click();
  const removed = waitForApi(page, "DELETE", /\/placements\/pc$/);
  await page
    .getByRole("group", { name: "カウントダウンの操作" })
    .getByRole("button", { name: "外す" })
    .click();
  expect((await removed).ok()).toBe(true);
  await expect(countdown).toHaveCount(0);

  // 空いたところへ、ToDo を矢印キーで動かす（No 11）
  const todo = page.getByRole("button", { name: /^ToDo、/ });
  await expect(todo).toHaveAccessibleName(/2列目・3行目/);
  const moved = waitForApi(page, "PUT", /\/placements\/pc$/);
  await todo.focus();
  await page.keyboard.press("ArrowRight");
  expect((await moved).ok()).toBe(true);
  await expect(todo).toHaveAccessibleName(/3列目・3行目/);

  // ToDo の設定で、項目を足す（No 20）
  await todo.click();
  await page
    .getByRole("group", { name: "ToDoの操作" })
    .getByRole("button", { name: "設定" })
    .click();
  const added = waitForApi(page, "POST", /\/todo-items$/);
  await page.getByRole("textbox", { name: "項目を追加" }).fill("牛乳を買う");
  await page.keyboard.press("Enter");
  expect((await added).ok()).toBe(true);

  // 表示モードで、ToDo にチェックを付ける（No 27）
  await page.getByRole("link", { name: "表示モードへ" }).click();
  await expect(page).toHaveURL(/\/$/);
  const item = page.getByRole("checkbox", { name: "牛乳を買う" });
  await expect(item).not.toBeChecked();
  // チェックの印は絵で描いていて、本物のチェックボックスは見えないように隠してある。
  // 使う人と同じく、項目の文字を押す（前の編集モードの画面も、隠れたまま残っているので、
  // 見えている ToDo のウィジェットの中から探す）
  const checked = waitForApi(page, "PATCH", /\/todo-items\/[^/]+$/);
  await page
    .getByRole("region", { name: "ToDo" })
    .getByText("牛乳を買う", { exact: true })
    .click();
  expect((await checked).ok()).toBe(true);
  await expect(item).toBeChecked();

  // 読み直しても、チェックも、編集した並びも残っている
  await page.reload();
  await expect(
    page.getByRole("checkbox", { name: "牛乳を買う" }),
  ).toBeChecked();
  await page.goto("/edit");
  await expect(
    page.getByRole("button", { name: /^ToDo、/ }),
  ).toHaveAccessibleName(/3列目・3行目/);
  await expect(
    page.getByRole("button", { name: /^カウントダウン、/ }),
  ).toHaveCount(0);
});

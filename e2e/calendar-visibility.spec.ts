import { expect, test, type Page } from "@playwright/test";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";

import { auth } from "../src/server/auth";
import { db } from "../src/server/db";
import { calendarSubscriptions } from "../src/server/db/schema";
import type { BoardDetail } from "../src/lib/board/schema";

// カレンダーの表示・非表示の切り替え。
// 購読は DB に直接入れ、予定の読み込み（/calendar-events）はブラウザ側で受けて、
// 画面から送った購読の ID（subscriptions）に合わせて答える

async function prepareCalendar(page: Page, email: string) {
  // 既存の E2E とボードを共有しない
  const testAuth = betterAuth({ ...auth.options, plugins: [testUtils()] });
  const ctx = await testAuth.$context;
  const user = await ctx.test.saveUser(
    ctx.test.createUser({ email, name: "テスト" }),
  );
  await page.context().clearCookies();
  await page
    .context()
    .addCookies(
      await ctx.test.getCookies({ userId: user.id, domain: "localhost" }),
    );
  const created = await page.request.post("/api/boards", {
    data: { templateId: "basic" },
    headers: { Origin: "http://localhost:3100" },
  });
  expect(created.status()).toBe(201);
  const board: BoardDetail = await created.json();
  const calendar = board.widgets.find((widget) => widget.type === "calendar");
  if (!calendar) throw new Error("テスト用のカレンダーがありません");
  const [subscription] = await db
    .insert(calendarSubscriptions)
    .values({
      widgetId: calendar.id,
      source: "google",
      googleCalendarId: email,
      name: "仕事",
      color: "purple",
    })
    .returning({ id: calendarSubscriptions.id });
  if (!subscription) throw new Error("テスト用の購読を登録できませんでした");
  return { widgetId: calendar.id, subscriptionId: subscription.id };
}

function mockCalendarEvents(subscriptionId: string, account: string) {
  const now = new Date();
  return {
    subscriptions: [
      {
        id: subscriptionId,
        source: "google",
        googleCalendarId: account,
        name: "仕事",
        color: "purple",
        visible: true,
        lastFetchedAt: now.toISOString(),
        lastError: null,
      },
    ],
    events: [
      {
        id: "meeting",
        subscriptionId,
        title: "テストの予定",
        start: now.toISOString(),
        end: new Date(now.getTime() + 3600_000).toISOString(),
        allDay: false,
      },
    ],
    googleCalendars: [{ subscriptionId, account }],
  };
}

test("カレンダーの表示・非表示を切り替える", async ({ page }) => {
  await page.route(/open-meteo\.com/, (route) => route.abort());
  const email = "cal-visible@example.com";
  const { subscriptionId } = await prepareCalendar(page, email);

  // 予定の読み込みを受けて、画面が指定した購読の分だけ答える。
  // どの ID で読みに来たかも記録する（隠したあとは読みに行かないことを確かめる）
  const full = mockCalendarEvents(subscriptionId, email);
  const requestedIds: (string[] | null)[] = [];
  await page.route("**/api/widgets/*/calendar-events?*", (route) => {
    const url = new URL(route.request().url());
    const ids = url.searchParams.get("subscriptions")?.split(",") ?? null;
    requestedIds.push(ids);
    const include = ids === null || ids.includes(subscriptionId);
    route.fulfill({
      json: include
        ? full
        : { subscriptions: [], events: [], googleCalendars: [] },
    });
  });

  // 編集モードで、カレンダーの設定を開く
  await page.goto("/edit");
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();

  // はじめは表示中。予定が見えている
  const toggle = page.getByRole("button", { name: "「仕事」を表示する" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("テストの予定").first()).toBeVisible();

  // 非表示に切り替える。保存の応答を止めておき、保存が終わる前に
  // 予定が消えること（楽観更新）を確かめる
  let releasePatch!: () => void;
  const patchGate = new Promise<void>((resolve) => {
    releasePatch = resolve;
  });
  await page.route("**/api/calendar-subscriptions/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await patchGate;
    return route.continue();
  });
  const hidden = page.waitForResponse(
    (res) =>
      res.request().method() === "PATCH" &&
      /\/api\/calendar-subscriptions\//.test(new URL(res.url()).pathname),
  );
  await toggle.click();
  // 保存はまだ終わっていないが、予定は消えている
  await expect(page.getByText("テストの予定")).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("非表示")).toBeVisible();
  releasePatch();
  expect((await hidden).ok()).toBe(true);

  // 非表示の保存が済んだので、ここからの読み込みを見る
  expect(
    requestedIds.some((ids) => ids !== null && ids.includes(subscriptionId)),
  ).toBe(true); // 隠す前は読んでいた
  requestedIds.length = 0;

  // 読み直しても非表示のまま（パネルを開き直して確かめる）。
  // 表示モードでは案内が出て、Google カレンダーを開くリンクはない
  await page.reload();
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();
  await expect(
    page.getByRole("button", { name: "「仕事」を表示する" }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("link", { name: "表示モードへ" }).click();
  await expect(page).toHaveURL(/\/$/);
  // 裏に残っている編集モードの画面にも同じ案内が出るので、先頭の1つを見る
  await expect(
    page.getByText(/表示するカレンダーがありません/).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Google カレンダーを開く/ }),
  ).toHaveCount(0);

  // 全部隠しているあいだは、予定の読み込みがいっさい走らない
  expect(requestedIds).toEqual([]);

  // 編集に戻って、表示に戻す。保存が済むと予定が戻る
  await page.mouse.move(640, 360);
  await page.getByRole("link", { name: "編集に戻る" }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByRole("button", { name: /^カレンダー、/ }).click();
  await page
    .getByRole("group", { name: "カレンダーの操作" })
    .getByRole("button", { name: "設定" })
    .click();
  const toggleAgain = page.getByRole("button", { name: "「仕事」を表示する" });
  await expect(toggleAgain).toHaveAttribute("aria-pressed", "false");
  const shown = page.waitForResponse(
    (res) =>
      res.request().method() === "PATCH" &&
      /\/api\/calendar-subscriptions\//.test(new URL(res.url()).pathname),
  );
  await toggleAgain.click();
  expect((await shown).ok()).toBe(true);
  await expect(toggleAgain).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("テストの予定").first()).toBeVisible();

  // 表示モードでも予定と Google カレンダーを開くリンクが戻っている
  await page.getByRole("link", { name: "表示モードへ" }).click();
  await expect(page.getByText("テストの予定").first()).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Google カレンダーを開く/ }),
  ).toBeVisible();
});

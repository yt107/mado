import { defineConfig, devices } from "@playwright/test";

import { AUTH_FILE } from "./e2e/constants";

// E2E テスト（ブラウザを動かして、主な流れを確かめる）の設定。
// Next.js の案内どおり、本番と同じようにビルドしたアプリを動かして試す。
// DB は、自分の PC（CI では GitHub Actions）の Postgres の mado_e2e だけを使う。
// 開発用（mado-dev）や本番の DB には触らない（e2e/auth.setup.ts で確かめてから始める）

const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;

// テストのときだけの値。どれも本物の秘密ではない（本番や開発用の値は使わない）
const env = {
  DATABASE_URL:
    process.env.E2E_DATABASE_URL ?? "postgres://localhost:5432/mado_e2e",
  BETTER_AUTH_URL: BASE_URL,
  BETTER_AUTH_SECRET: "e2e-only-secret-for-local-test-database",
  GOOGLE_CLIENT_ID: "e2e",
  GOOGLE_CLIENT_SECRET: "e2e",
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};

// ログインの Cookie を作るテスト（e2e/auth.setup.ts）も、アプリと同じ DB と鍵を使う
Object.assign(process.env, env);

export default defineConfig({
  testDir: "./e2e",
  // 1つの DB を順に使うので、1本ずつ動かす
  workers: 1,
  fullyParallel: false,
  // test.only の消し忘れで、ほかのテストが飛ばされないようにする
  forbidOnly: Boolean(process.env.CI),
  // 1回目で DB を作り直すので、やり直しはしない（失敗は、そのまま失敗として見る）
  retries: 0,
  // 画面が変わるのを待つ時間。PC が混んでいると、5 秒（決まりの値）では足りないことがあった
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: BASE_URL,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    // 失敗したときだけ、あとから見直せる記録（trace）を残す
    trace: "retain-on-failure",
  },
  projects: [
    // DB を作り直し、テスト用のユーザーでログインした状態を作る
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: AUTH_FILE },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    // ビルドした standalone のサーバーを動かす（Dockerfile と同じく、.next/static を横に置く）。
    // CI では、前の手順でビルドしてあるので、ビルドしない
    command: `${process.env.CI ? "" : "npm run build && "}cp -R .next/static .next/standalone/.next/ && node .next/standalone/server.js`,
    url: `${BASE_URL}/api/health`,
    // 開発用のサーバー（mado-dev につながっている）を使ってしまわないよう、いつも自分で起動する
    reuseExistingServer: false,
    env: { ...env, PORT: String(PORT), HOSTNAME: "localhost" },
    timeout: 180_000,
  },
});

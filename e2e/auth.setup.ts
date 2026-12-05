import { test as setup } from "@playwright/test";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { auth } from "../src/server/auth";
import { isLocalDatabase } from "../src/server/db/ssl";
import { AUTH_FILE } from "./constants";

// テストの前に、テスト用の DB を作り直し、テスト用のユーザーでログインした状態を作る。
// Google のログイン画面は自動では通せないので、Better Auth のテスト用の機能（testUtils）で
// セッションを作り、その Cookie をブラウザに渡す。testUtils は本物の設定には入れない
// （単体テストの __tests__/helpers/test-auth.ts と同じ）

const DATABASE_NAME = "mado_e2e";

setup(
  "テスト用の DB を作り直し、ログインした状態を用意する",
  async ({ page }) => {
    const url = process.env.DATABASE_URL ?? "";
    // 中身を消すので、自分の PC の mado_e2e でなければ、何もせずに止める（開発用や本番を消さないため）
    if (
      !isLocalDatabase(url) ||
      new URL(url).pathname !== `/${DATABASE_NAME}`
    ) {
      throw new Error(
        `E2E テストは、自分の PC の Postgres の ${DATABASE_NAME} だけで動かします`,
      );
    }

    // 前のテストのデータを消し、本物のマイグレーションでテーブルを作り直す
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    try {
      await sql.unsafe(
        "DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;",
      );
      // マイグレーションは、Supabase にあるロール（postgres、anon など）を使う。
      // 手元の Postgres にはないので、先に作る（ログインできないロールとして作る）
      await sql.unsafe(`
      DO $$
      DECLARE name text;
      BEGIN
        FOREACH name IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
          IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = name) THEN
            EXECUTE format('CREATE ROLE %I', name);
          END IF;
        END LOOP;
      END $$;
    `);
      await migrate(drizzle({ client: sql }), { migrationsFolder: "drizzle" });
    } finally {
      await sql.end();
    }

    // テスト用のユーザーを作り、ログインした状態の Cookie をブラウザに入れて、ファイルに残す
    const testAuth = betterAuth({ ...auth.options, plugins: [testUtils()] });
    const ctx = await testAuth.$context;
    const user = await ctx.test.saveUser(
      ctx.test.createUser({ email: "e2e@example.com", name: "テスト" }),
    );
    const cookies = await ctx.test.getCookies({
      userId: user.id,
      domain: "localhost",
    });
    await page.context().addCookies(cookies);
    await page.context().storageState({ path: AUTH_FILE });
  },
);

import { describe, expect, test } from "vitest";

import { isLocalDatabase, sslFor } from "@/server/db/ssl";
import { supabaseCa } from "@/server/db/supabase-ca";

describe("DB につなぐときの確かめ方", () => {
  test("Supabase には、Supabase の証明書で確かめてつなぐ（本番と開発用）", () => {
    const url =
      "postgresql://postgres.abcdefghijklmnopqrst:pass@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres";
    expect(isLocalDatabase(url)).toBe(false);
    expect(sslFor(url)).toEqual({ ca: supabaseCa });
  });

  test("自分の PC の Postgres（E2E テスト用）だけは、確かめずにつなぐ", () => {
    for (const url of [
      "postgres://localhost:5432/mado_e2e",
      "postgres://postgres:postgres@127.0.0.1:5432/mado_e2e",
      "postgres://[::1]:5432/mado_e2e",
    ]) {
      expect(isLocalDatabase(url)).toBe(true);
      expect(sslFor(url)).toBe(false);
    }
  });

  test("名前に localhost を含むだけのほかのサーバーには、確かめてつなぐ", () => {
    for (const url of [
      "postgres://u:p@localhost.example.com:5432/db",
      "postgres://localhost:p@db.example.com:5432/db",
      // ?host= があると、postgres はそちらにつなぐ
      "postgres://localhost:5432/mado_e2e?host=db.example.com",
    ]) {
      expect(isLocalDatabase(url)).toBe(false);
      expect(sslFor(url)).toEqual({ ca: supabaseCa });
    }
  });

  test("URL がないか読み取れないときは、止まらずに、確かめてつなぐほうにする", () => {
    for (const url of [undefined, "", "not a url"]) {
      expect(isLocalDatabase(url)).toBe(false);
      expect(sslFor(url)).toEqual({ ca: supabaseCa });
    }
  });
});

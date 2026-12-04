// @vitest-environment node
import { describe, expect, test } from "vitest";

import {
  isRateLimited,
  nextRetryAt,
  parseRetryAfter,
} from "@/server/net/rate-limit";
import { SafeFetchError } from "@/server/net/safe-fetch";

const now = new Date("2026-12-04T13:00:00.000Z");
const minutes = (date: Date) => (date.getTime() - now.getTime()) / 60_000;

describe("断られたときに待つ時間", () => {
  test("429 と 503 だけを「断られた」とみなす", () => {
    const http = (status: number) =>
      new SafeFetchError("http_error", "読み込めませんでした", { status });
    expect(isRateLimited(http(429))).toBe(true);
    expect(isRateLimited(http(503))).toBe(true);
    expect(isRateLimited(http(404))).toBe(false);
    expect(isRateLimited(new SafeFetchError("timeout", "時間切れ"))).toBe(
      false,
    );
    expect(isRateLimited(new Error("ほかの失敗"))).toBe(false);
  });

  test("Retry-After は、秒数でも HTTP の日時でも読む", () => {
    expect(parseRetryAfter("120", now)).toBe(120_000);
    expect(parseRetryAfter("Fri, 04 Dec 2026 14:00:00 GMT", now)).toBe(
      3_600_000,
    );
    // 過ぎた日時は 0、読めないものと空は null
    expect(parseRetryAfter("Fri, 04 Dec 2026 12:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("あとで", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });

  test("続けて断られるほど、30分・1時間・2時間と延ばし、2時間で止める", () => {
    expect(minutes(nextRetryAt(1, null, now))).toBe(30);
    expect(minutes(nextRetryAt(2, null, now))).toBe(60);
    expect(minutes(nextRetryAt(3, null, now))).toBe(120);
    expect(minutes(nextRetryAt(10, null, now))).toBe(120);
  });

  test("Retry-After のほうが長ければ従う。ただし1日まで", () => {
    expect(minutes(nextRetryAt(1, "10800", now))).toBe(180);
    // 短ければ、決めた時間を待つ（すぐにやり直さない）
    expect(minutes(nextRetryAt(1, "60", now))).toBe(30);
    expect(minutes(nextRetryAt(1, String(3 * 24 * 60 * 60), now))).toBe(
      24 * 60,
    );
  });
});

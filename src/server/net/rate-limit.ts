import { SafeFetchError } from "./safe-fetch";

// 相手に「多すぎる」（429）や「混み合っている」（503）と断られたときに、どれだけ待ってから読み直すか。
// すぐにやり直すと、断られる時間がかえって延びるので、続けて断られるほど待つ時間を延ばす
// （30分、1時間、2時間。2時間で止める）。相手が Retry-After で待つ時間を言ってきて、
// それのほうが長ければ、そちらに従う（ただし1日まで）

const MINUTE_MS = 60 * 1000;
export const RATE_LIMIT_BASE_MS = 30 * MINUTE_MS;
export const RATE_LIMIT_MAX_MS = 120 * MINUTE_MS;
const RETRY_AFTER_MAX_MS = 24 * 60 * MINUTE_MS;

export function isRateLimited(error: unknown): error is SafeFetchError {
  return (
    error instanceof SafeFetchError &&
    (error.status === 429 || error.status === 503)
  );
}

// Retry-After（秒数か、HTTP の日時）を、今から待つミリ秒にする。読めなければ null
export function parseRetryAfter(
  value: string | null,
  now: Date,
): number | null {
  const text = value?.trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, at - now.getTime());
}

// count 回続けて断られたときに、次に読みに行ってよい日時
export function nextRetryAt(
  count: number,
  retryAfter: string | null,
  now: Date,
): Date {
  const backoff = Math.min(
    RATE_LIMIT_BASE_MS * 2 ** Math.max(0, count - 1),
    RATE_LIMIT_MAX_MS,
  );
  const asked = Math.min(
    parseRetryAfter(retryAfter, now) ?? 0,
    RETRY_AFTER_MAX_MS,
  );
  return new Date(now.getTime() + Math.max(backoff, asked));
}

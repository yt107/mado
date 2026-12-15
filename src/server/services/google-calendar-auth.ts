import { and, eq } from "drizzle-orm";

import { GOOGLE_CALENDAR_SCOPES } from "@/lib/widgets/calendar";

import { auth } from "../auth";
import { db } from "../db";
import { accounts } from "../db/schema";
import { logWarning } from "../log";

// Better Auth が保存している Google アカウントから、Calendar API 用のアクセストークンを取り出す。
// 期限が切れていれば Better Auth がリフレッシュトークンで自動で取り直し、DB に保存し直す

const FULL_CALENDAR_SCOPES = new Set([
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/calendar.readonly",
]);

export type GoogleCalendarScopeState =
  "ok" | "not_connected" | "missing_scopes";

export type GoogleCalendarTokenResult =
  | { ok: true; accessToken: string }
  | {
      ok: false;
      status: "not_connected" | "missing_scopes" | "reauth_required";
    };

// accounts.scope（スペースまたはカンマ区切り）を見て、カレンダーを読む許可がそろっているかを調べる
export function classifyGoogleCalendarScopes(
  scope: string | null,
): GoogleCalendarScopeState {
  if (!scope) return "not_connected";
  const granted = new Set(scope.split(/[\s,]+/).filter(Boolean));
  for (const full of FULL_CALENDAR_SCOPES) {
    if (granted.has(full)) return "ok";
  }
  const hasList = granted.has(GOOGLE_CALENDAR_SCOPES[0]);
  const hasEvents = granted.has(GOOGLE_CALENDAR_SCOPES[1]);
  if (hasList && hasEvents) return "ok";
  if (hasList || hasEvents) return "missing_scopes";
  return "not_connected";
}

export async function getGoogleCalendarAccessToken(
  userId: string,
): Promise<GoogleCalendarTokenResult> {
  const [account] = await db
    .select({ id: accounts.id, scope: accounts.scope })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "google")))
    .limit(1);

  if (!account) {
    return { ok: false, status: "not_connected" };
  }

  const scopeState = classifyGoogleCalendarScopes(account.scope);
  if (scopeState !== "ok") {
    return { ok: false, status: scopeState };
  }

  try {
    const token = await auth.api.getAccessToken({
      body: { accountId: account.id, userId },
    });
    if (!token.accessToken) {
      return { ok: false, status: "reauth_required" };
    }
    return { ok: true, accessToken: token.accessToken };
  } catch (error) {
    // トークンそのものはログに残さない
    logWarning("Google カレンダーのトークンを取得できませんでした", {
      userId,
      reason: error instanceof Error ? error.name : "unknown",
    });
    return { ok: false, status: "reauth_required" };
  }
}

import * as z from "zod";

import { memoBodySchema } from "./widgets/memo";

// まだ保存できていないメモの本文（下書き）を、この端末のブラウザ（localStorage）に残す。
// 送る前にタブを閉じたり、再読み込みしたり、電池が切れたりしても、次に編集モードを開いたときに戻せるように。
// 保存できたとき、ログアウトしたとき、退会したときに消す（プライバシーポリシーの5）

const PREFIX = "mado:memo-draft:";

const draftSchema = z.object({
  body: memoBodySchema,
  // 打ち始めたときの、サーバーのメモの更新日時（まだ一度も保存していないメモは null）。
  // 次に開いたときに、ほかの端末でメモが変わったかを見分ける
  baseUpdatedAt: z.string().nullable(),
  // 下書きを残した日時
  savedAt: z.string(),
});

export type MemoDraft = z.infer<typeof draftSchema>;

function keyOf(userId: string, widgetId: string) {
  return `${PREFIX}${userId}:${widgetId}`;
}

function storageKeys() {
  // 消しながら順に読むと番号がずれるので、先にすべての key を取り出す
  return Array.from({ length: localStorage.length }, (_, i) =>
    localStorage.key(i),
  ).filter((key): key is string => key !== null);
}

function parse(raw: string | null): MemoDraft | null {
  if (raw === null) return null;
  try {
    const result = draftSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

// 残せなかったとき（ブラウザの設定、容量がいっぱいなど）は false。
// そのときは今までどおり、画面を開いているあいだだけ覚えておく
export function saveMemoDraft(
  userId: string,
  widgetId: string,
  draft: MemoDraft,
): boolean {
  try {
    localStorage.setItem(keyOf(userId, widgetId), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function removeMemoDraft(userId: string, widgetId: string) {
  try {
    localStorage.removeItem(keyOf(userId, widgetId));
  } catch {
    // ブラウザの設定などで読み書きできない
  }
}

// このユーザーの下書きを、ウィジェットの ID ごとに読む。壊れているものは消す
export function readMemoDrafts(userId: string): Map<string, MemoDraft> {
  const drafts = new Map<string, MemoDraft>();
  const prefix = `${PREFIX}${userId}:`;
  try {
    for (const key of storageKeys()) {
      if (!key.startsWith(prefix)) continue;
      const draft = parse(localStorage.getItem(key));
      if (draft) {
        drafts.set(key.slice(prefix.length), draft);
      } else {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // ブラウザの設定などで読み書きできない
  }
  return drafts;
}

// すべての下書きを消す（ログアウト、退会）。共用の端末に残さないため、ほかのユーザーの分も消す
export function clearMemoDrafts() {
  try {
    for (const key of storageKeys()) {
      if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // ブラウザの設定などで読み書きできない
  }
}

export type DraftDecision = "discard" | "restore" | "ask";

// 次に編集モードを開いたとき、残っていた下書きをどうするか。
// - discard：サーバーと同じ本文（もう保存できている）なので、消す
// - restore：打ち始めてから、サーバーのメモが変わっていない。画面に戻して送る
// - ask：ほかの端末でメモが変わった。どちらを使うか、利用者に選んでもらう
export function decideMemoDraft(
  draft: MemoDraft,
  server: { body: string; updatedAt: string } | null,
): DraftDecision {
  if (draft.body === (server?.body ?? "")) return "discard";
  return (server?.updatedAt ?? null) === draft.baseUpdatedAt
    ? "restore"
    : "ask";
}

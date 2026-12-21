import type {
  CalendarColor,
  CalendarSubscription,
} from "@/lib/widgets/calendar";

// ボード全体を再取得しているあいだに、保存キュー外の更新（カレンダー購読の登録など）が
// 重なったとき、古いスナップショットで新しい購読を上書きしないように調整する
export type BoardReloadGuard = {
  // キュー外の更新（POST）を始める／終える
  beginExternalMutation: () => void;
  endExternalMutation: () => void;
  // 登録成功分を画面に反映したタイミングを記録する
  markExternalMutation: () => void;
  // 実行中のキュー外更新がすべて終わるまで待つ
  waitForIdle: () => Promise<void>;
  // ボード GET の開始トークンを取る（キュー外更新が進行中なら -1）
  beginReload: () => number;
  // 取得したスナップショットをそのまま画面に反映してよいか（途中で更新があれば false）
  canApplyReload: (token: number) => boolean;
};

export function createBoardReloadGuard(): BoardReloadGuard {
  let version = 0;
  let inFlight = 0;
  const idleWaiters: Array<() => void> = [];

  function notifyIdle() {
    if (inFlight !== 0) return;
    while (idleWaiters.length > 0) {
      idleWaiters.shift()?.();
    }
  }

  return {
    beginExternalMutation() {
      inFlight += 1;
      version += 1;
    },
    endExternalMutation() {
      inFlight = Math.max(0, inFlight - 1);
      version += 1;
      notifyIdle();
    },
    markExternalMutation() {
      version += 1;
    },
    waitForIdle() {
      if (inFlight === 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        idleWaiters.push(resolve);
      });
    },
    beginReload() {
      return inFlight > 0 ? -1 : version;
    },
    canApplyReload(token: number) {
      return token !== -1 && inFlight === 0 && version === token;
    },
  };
}

export type PendingCalendarPatch = {
  name?: string;
  color?: CalendarColor;
  visible?: boolean;
};

// 購読一覧を再同期するときに、保存キューで送信待ちの編集・削除が古い GET で巻き戻らないようにする
export type PendingCalendarChanges = {
  recordPatch: (subscriptionId: string, patch: PendingCalendarPatch) => number;
  settlePatch: (subscriptionId: string, seq: number) => void;
  recordDelete: (subscriptionId: string) => number;
  settleDelete: (subscriptionId: string, seq: number) => void;
  clear: () => void;
  apply: (subscriptions: CalendarSubscription[]) => CalendarSubscription[];
};

export function createPendingCalendarChanges(): PendingCalendarChanges {
  let seq = 0;
  const patches = new Map<
    string,
    { patch: PendingCalendarPatch; seq: number }
  >();
  const deletes = new Map<string, number>();

  return {
    recordPatch(subscriptionId, patch) {
      seq += 1;
      const previous = patches.get(subscriptionId)?.patch;
      patches.set(subscriptionId, {
        patch: { ...previous, ...patch },
        seq,
      });
      return seq;
    },
    settlePatch(subscriptionId, settledSeq) {
      if (patches.get(subscriptionId)?.seq === settledSeq) {
        patches.delete(subscriptionId);
      }
    },
    recordDelete(subscriptionId) {
      seq += 1;
      deletes.set(subscriptionId, seq);
      patches.delete(subscriptionId);
      return seq;
    },
    settleDelete(subscriptionId, settledSeq) {
      if (deletes.get(subscriptionId) === settledSeq) {
        deletes.delete(subscriptionId);
      }
    },
    clear() {
      patches.clear();
      deletes.clear();
    },
    apply(subscriptions) {
      return subscriptions
        .filter((subscription) => !deletes.has(subscription.id))
        .map((subscription) => {
          const pending = patches.get(subscription.id);
          return pending ? { ...subscription, ...pending.patch } : subscription;
        });
    },
  };
}

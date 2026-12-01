"use client";

import { useCallback, useRef, useState } from "react";

// offline は、通信できずに待っているところ（つながったら、自動で送り直す）
export type SaveStatus = "saved" | "saving" | "offline" | "failed";

type Task = {
  // 同じ key の保存は、新しい値だけを送ればよい（メモの本文や設定など、値の全部を送るもの）
  key?: string;
  send: () => Promise<{ ok: boolean; status: number }>;
};

type Options = {
  // ログインが切れていたとき
  onUnauthorized: () => void;
  // 保存を断られたときに、サーバーの状態を読む。返した関数を呼ぶと、画面をその状態に戻す
  loadServerState: () => Promise<() => void>;
};

// 送り直すまでの間隔（何度も失敗したら、だんだん長くする）
const RETRY_DELAYS_MS = [1000, 2000, 5000, 10_000, 30_000];

function retryDelay(failures: number) {
  return RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1]!;
}

// サーバーが混んでいる、起動している途中など、あとで送れば通るかもしれない応答
function isTemporary(status: number) {
  return status >= 500 || status === 429;
}

// 次に送るまで待つ。待っているあいだにネットワークにつながったら、すぐに終えて true を返す
function waitForRetry(ms: number) {
  return new Promise<boolean>((resolve) => {
    function finish(online: boolean) {
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      resolve(online);
    }
    const onOnline = () => finish(true);
    const timer = setTimeout(() => finish(false), ms);
    window.addEventListener("online", onOnline);
  });
}

// 自動保存。操作のたびに送るが、送る順番がずれないように、1つずつ順に送る。
// - 通信できないときは、画面はそのままにして、つながるまで送り直す
// - サーバーのエラー（5xx）は、何度か送り直す
// - 断られたとき（400・404・409 など）や、送り直してもだめなときは、残りを送り終えてから、
//   画面をサーバーの状態に戻す
// 送り直しても同じ結果になる保存（何度送ってもよいもの）だけを渡す
export function useSaveQueue({ onUnauthorized, loadServerState }: Options) {
  const tasks = useRef<Task[]>([]);
  const sending = useRef<Task | null>(null);
  const working = useRef(false);
  const [status, setStatus] = useState<SaveStatus>("saved");

  const work = useCallback(async () => {
    if (working.current) return;
    working.current = true;
    setStatus("saving");

    const remove = (task: Task) => {
      tasks.current = tasks.current.filter((t) => t !== task);
    };
    let failed = false;
    let needsReload = false;
    // 続けて失敗した回数
    let networkFailures = 0;
    let serverErrors = 0;

    for (;;) {
      const task = tasks.current[0];
      if (!task && !needsReload) break;

      try {
        if (!task) {
          const apply = await loadServerState();
          // 読んでいるあいだに次の操作があったら、それを送ってから読み直す
          if (tasks.current.length === 0) {
            apply();
            needsReload = false;
          }
        } else {
          sending.current = task;
          const res = await task.send();
          sending.current = null;
          if (
            isTemporary(res.status) &&
            serverErrors < RETRY_DELAYS_MS.length
          ) {
            serverErrors += 1;
            setStatus("saving");
            await waitForRetry(retryDelay(serverErrors));
            continue;
          }
          remove(task);
          serverErrors = 0;
          if (res.status === 401) {
            // ログインし直すまで、残りも保存できない
            tasks.current = [];
            needsReload = false;
            failed = true;
            onUnauthorized();
          } else if (!res.ok) {
            failed = true;
            needsReload = true;
          }
        }
        networkFailures = 0;
        setStatus("saving");
      } catch {
        // 通信できなかった（fetch は、応答を受け取れなかったときだけ例外になる）
        sending.current = null;
        networkFailures += 1;
        setStatus("offline");
        if (await waitForRetry(retryDelay(networkFailures))) {
          networkFailures = 0;
        }
      }
    }

    working.current = false;
    setStatus(failed ? "failed" : "saved");
  }, [onUnauthorized, loadServerState]);

  const run = useCallback(
    (send: Task["send"], key?: string) => {
      if (key !== undefined) {
        // まだ送っていない古い保存は、新しいものに置きかえる
        tasks.current = tasks.current.filter(
          (task) => task.key !== key || task === sending.current,
        );
      }
      tasks.current.push({ key, send });
      void work();
    },
    [work],
  );

  return { run, status };
}

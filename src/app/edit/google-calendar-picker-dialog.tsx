"use client";

import { CalendarCheck, Check, CircleAlert, LoaderCircle } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";

import {
  CALENDAR_SUBSCRIPTIONS_MAX,
  initialGoogleCalendarSelection,
  type CalendarSubscription,
  type GoogleCalendarListItem,
} from "@/lib/widgets/calendar";

// 1件登録した結果。stopRemaining が true なら、残りの登録は送らない
// （通信できない、ログインが切れた、上限到達、ウィジェットがない など）。
// needsSync が true なら、結果が不確定または 409 のためサーバーの最新購読と同期する
export type CreateCalendarResult =
  | { ok: true; subscription: CalendarSubscription }
  | {
      ok: false;
      message: string;
      stopRemaining: boolean;
      needsSync?: boolean;
    };

type Props = {
  // null のあいだは Google カレンダーの一覧を読み込み中
  calendars: GoogleCalendarListItem[] | null;
  subscriptions: CalendarSubscription[];
  // サーバーに登録するだけ（ボードの state は変えない）
  onCreate: (googleCalendarId: string) => Promise<CreateCalendarResult>;
  // 1回の送信で登録できた分をまとめてボードに反映する
  onCreated: (created: CalendarSubscription[]) => void;
  // 通信エラーや 409 のあとにサーバーの最新購読を読み直す（取得できた一覧を返す）
  onSync?: () => Promise<CalendarSubscription[] | null>;
  // ダイアログが実際に開いたときに呼ぶ
  onOpened?: () => void;
  // ダイアログを閉じた（二度開かないように親の pending を消す）
  onDone: () => void;
};

function summaryOf(
  createdCount: number,
  syncedCount: number,
  failedCount: number,
  stopMessage: string | null,
): string {
  const savedCount = createdCount + syncedCount;
  if (stopMessage !== null) {
    return savedCount > 0
      ? `${stopMessage}（${savedCount}件は登録済みです）`
      : stopMessage;
  }
  if (createdCount > 0) {
    return `${createdCount}件を登録しました。${failedCount}件は登録できませんでした。もう一度試すか、あとでカレンダーの設定から追加できます。`;
  }
  if (syncedCount > 0) {
    return `登録済みの状態を反映しました。${failedCount}件は登録できませんでした。もう一度試すか、あとでカレンダーの設定から追加できます。`;
  }
  return "登録できませんでした。もう一度試すか、あとでカレンダーの設定から追加できます。";
}

// Google カレンダーの連携を終えて編集モードへ戻った直後に、表示するカレンダーを選んでもらうダイアログ。
// ブラウザの dialog を showModal() で開く（裏の画面は操作できない。送信中でなければ Esc で閉じられる）
export function GoogleCalendarPickerDialog({
  calendars,
  subscriptions,
  onCreate,
  onCreated,
  onSync,
  onOpened,
  onDone,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submittingRef = useRef(false);
  const closeRequestedRef = useRef(false);
  const unmountedRef = useRef(false);
  const doneCalledRef = useRef(false);
  const id = useId();
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;

  // null のあいだは初期選択（メインのカレンダー）を使う
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [phase, setPhase] = useState<"idle" | "submitting">("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  // 送信中に登録できた ID（送信が終わって onCreated で反映するまで、行の状態と残り枠を合わせるため）
  const [createdIds, setCreatedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const [notice, setNotice] = useState<string | null>(null);

  function callDoneOnce() {
    if (doneCalledRef.current) return;
    doneCalledRef.current = true;
    onDone();
  }

  const notifyOpened = useEffectEvent(() => {
    onOpened?.();
  });

  const abortOnUnmount = useEffectEvent(() => {
    callDoneOnce();
  });

  useEffect(() => {
    unmountedRef.current = false;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      notifyOpened();
    }
    return () => {
      unmountedRef.current = true;
      if (submittingRef.current) {
        // 送信中に画面幅の変更などでアンマウントされたときは、進行中の1件だけ待って止める
        closeRequestedRef.current = true;
        abortOnUnmount();
      }
    };
  }, []);

  // 読み込み完了時に、操作中のフォーカス（「あとで選ぶ」など）を奪わない。
  // ダイアログ内の要素にフォーカスが当たっていないときだけ最初の選択欄へ移す
  const loaded = calendars !== null;
  useEffect(() => {
    if (!loaded) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const active = document.activeElement;
    if (active && active !== dialog && dialog.contains(active)) return;
    dialog.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus();
  }, [loaded]);

  const registeredGoogleIds = new Set(
    subscriptions.flatMap((subscription) =>
      subscription.source === "google" && subscription.googleCalendarId !== null
        ? [subscription.googleCalendarId]
        : [],
    ),
  );
  const registered = new Set([...registeredGoogleIds, ...createdIds]);
  // 送信途中にボード再取得で同じ購読が subscriptions に入っても、残り枠を二重に引かない
  const pendingCreatedCount = [...createdIds].filter(
    (calendarId) => !registeredGoogleIds.has(calendarId),
  ).length;
  const remaining = Math.max(
    0,
    CALENDAR_SUBSCRIPTIONS_MAX - subscriptions.length - pendingCreatedCount,
  );
  const selectable = (calendars ?? []).filter(
    (calendar) => !registered.has(calendar.id),
  );
  const selectableIds = new Set(selectable.map((calendar) => calendar.id));
  const rawSelected = new Set(
    [
      ...(picked ?? initialGoogleCalendarSelection(selectable, remaining)),
    ].filter((calendarId) => selectableIds.has(calendarId)),
  );
  // 表示中に残り枠が減ったときも、選択数を残り枠までに補正する
  const selected = new Set(
    selectable
      .filter((calendar) => rawSelected.has(calendar.id))
      .slice(0, remaining)
      .map((calendar) => calendar.id),
  );
  const atLimit = selected.size >= remaining;
  const anyAdded = (calendars ?? []).some((calendar) =>
    registered.has(calendar.id),
  );
  const submitting = phase === "submitting";

  function isClosedOrUnmounted(): boolean {
    return (
      closeRequestedRef.current ||
      unmountedRef.current ||
      !dialogRef.current?.open
    );
  }

  function toggle(calendarId: string) {
    if (submitting) return;
    setPicked(() => {
      const next = new Set(selected);
      if (next.has(calendarId)) {
        next.delete(calendarId);
      } else if (next.size < remaining) {
        next.add(calendarId);
      }
      return next;
    });
  }

  function requestClose() {
    if (submittingRef.current) return;
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    } else {
      callDoneOnce();
    }
  }

  function handleCancel(event: SyntheticEvent<HTMLDialogElement>) {
    if (submittingRef.current) {
      event.preventDefault();
    }
  }

  function handleClose() {
    if (submittingRef.current) {
      // 送信中に強制的に閉じられた場合は、進行中の1件が終わってから反映・完了する
      closeRequestedRef.current = true;
      return;
    }
    callDoneOnce();
  }

  async function submit() {
    if (submittingRef.current || calendars === null) return;
    // 一覧の表示順で直列に登録し、色の割り当て順と並び順をそろえる
    const ids = selectable
      .filter((calendar) => selected.has(calendar.id))
      .slice(0, remaining)
      .map((calendar) => calendar.id);
    if (ids.length === 0) return;

    submittingRef.current = true;
    setPhase("submitting");
    setFailures(new Map());
    setNotice(null);
    setProgress({ done: 0, total: ids.length });

    const created: CalendarSubscription[] = [];
    const createdById = new Set<string>();
    const succeeded = new Set<string>();
    const failed = new Map<string, string>();
    let stopMessage: string | null = null;
    let shouldSync = false;
    let done = 0;

    try {
      for (const calendarId of ids) {
        if (isClosedOrUnmounted()) break;
        let result: CreateCalendarResult;
        try {
          result = await onCreate(calendarId);
        } catch {
          result = {
            ok: false,
            message:
              "登録結果の確認に失敗しました。最新の状態を読み込んで確認してください",
            stopRemaining: true,
            needsSync: true,
          };
        }
        done += 1;
        if (result.ok) {
          created.push(result.subscription);
          createdById.add(calendarId);
          succeeded.add(calendarId);
          if (!unmountedRef.current) {
            setCreatedIds((prev) => new Set(prev).add(calendarId));
          }
        } else {
          failed.set(calendarId, result.message);
          if (result.needsSync) {
            shouldSync = true;
          }
          if (result.stopRemaining) {
            stopMessage = result.message;
          }
        }
        if (!unmountedRef.current) {
          setProgress({ done, total: ids.length });
        }
        // 実ブラウザの close() は close イベントより先に open を false にするため、応答直後にも確認する
        if (stopMessage !== null || isClosedOrUnmounted()) break;
      }

      // 成功した分は、一部失敗や中断があっても必ず1回だけまとめてボードへ反映する
      if (created.length > 0) {
        onCreated(created);
      }

      // 応答が失われた通信エラーや 409 があったときは、サーバーの最新購読と同期する
      if (shouldSync && onSync) {
        const synced = await onSync().catch(() => null);
        if (synced) {
          const syncedGoogleIds = new Set(
            synced
              .filter(
                (subscription) =>
                  subscription.source === "google" &&
                  subscription.googleCalendarId !== null,
              )
              .map((subscription) => subscription.googleCalendarId),
          );
          for (const calendarId of ids) {
            if (syncedGoogleIds.has(calendarId)) {
              succeeded.add(calendarId);
              failed.delete(calendarId);
            }
          }
          if (ids.every((calendarId) => succeeded.has(calendarId))) {
            stopMessage = null;
          }
        }
      }
    } finally {
      submittingRef.current = false;
      if (!unmountedRef.current) {
        setCreatedIds(new Set());
      }
    }

    if (isClosedOrUnmounted()) {
      callDoneOnce();
      return;
    }
    if (failed.size === 0 && stopMessage === null) {
      const dialog = dialogRef.current;
      if (dialog?.open) {
        dialog.close();
      } else {
        callDoneOnce();
      }
      return;
    }

    // 失敗した分と、途中で止まって送らなかった分だけを選んだまま残す
    const syncedOnlyCount = [...succeeded].filter(
      (calendarId) => !createdById.has(calendarId),
    ).length;
    setPicked(new Set(ids.filter((calendarId) => !succeeded.has(calendarId))));
    setFailures(failed);
    setNotice(
      summaryOf(created.length, syncedOnlyCount, failed.size, stopMessage),
    );
    setPhase("idle");
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={handleCancel}
      onClose={handleClose}
      className="m-auto w-[calc(100%-2rem)] max-w-130 rounded-2xl border border-line bg-card p-5 text-ink shadow-2xl backdrop:bg-black/60 sm:p-7"
    >
      <span
        aria-hidden
        className="grid size-12 place-items-center rounded-full bg-accent/15 text-accent-ink"
      >
        <CalendarCheck className="size-6" />
      </span>

      <h2 id={titleId} className="mt-5 text-xl font-bold">
        表示するカレンダーを選んでください
      </h2>
      <p id={descId} className="mt-2 text-sm leading-relaxed text-ink-2">
        Google
        カレンダーとつながりました。ボードに表示するカレンダーを選んでください。あとからカレンダーの設定でいつでも追加・削除できます。
      </p>

      {calendars === null ? (
        <p
          role="status"
          className="mt-5 flex items-center justify-center gap-2 rounded-xl bg-raised px-4 py-8 text-sm text-ink-3"
        >
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          カレンダーの一覧を読み込んでいます…
        </p>
      ) : (
        <fieldset className="mt-5">
          <legend className="sr-only">表示するカレンダー</legend>
          <ul
            aria-busy={submitting}
            className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded-xl border border-line p-1.5"
          >
            {calendars.map((calendar, index) => {
              const isRegistered = registered.has(calendar.id);
              const isSelected = selected.has(calendar.id);
              const disabled =
                submitting || isRegistered || (!isSelected && atLimit);
              const error = isRegistered
                ? undefined
                : failures.get(calendar.id);
              const errorId = `${id}-err-${index}`;
              return (
                <li key={calendar.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-raised has-disabled:cursor-default has-disabled:hover:bg-transparent">
                    <input
                      type="checkbox"
                      className="size-4.5 shrink-0"
                      checked={isRegistered || isSelected}
                      disabled={disabled}
                      aria-describedby={error ? errorId : undefined}
                      onChange={() => toggle(calendar.id)}
                    />
                    <span
                      className="min-w-0 flex-1 truncate text-sm font-medium"
                      title={calendar.name}
                    >
                      {calendar.name}
                    </span>
                    {calendar.primary && (
                      <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[0.625rem] text-ink-3">
                        メイン
                      </span>
                    )}
                    {isRegistered && (
                      <span className="flex shrink-0 items-center gap-1 text-[0.6875rem] text-ink-3">
                        <Check aria-hidden className="size-3.5" />
                        登録済み
                      </span>
                    )}
                  </label>
                  {error && (
                    <p id={errorId} className="pb-1 pl-10 text-xs text-danger">
                      {error}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <p
            aria-live="polite"
            className={`mt-3 text-xs ${
              atLimit && selected.size > 0 ? "text-accent-ink" : "text-ink-2"
            }`}
          >
            {atLimit && selected.size > 0
              ? "追加できる上限です。ほかを選ぶときは、どれかのチェックを外してください"
              : `${selected.size}件を選択中・あと${remaining}件まで追加できます`}
          </p>
        </fieldset>
      )}

      {notice && (
        <p
          role="alert"
          className="mt-3 flex gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 text-xs leading-relaxed text-danger"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {notice}
        </p>
      )}

      {submitting && (
        <p role="status" className="sr-only">
          {progress.total}件中{progress.done}件を処理しました
        </p>
      )}

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={requestClose}
          disabled={submitting}
          className="h-11 rounded-[10px] px-4 text-sm font-bold whitespace-nowrap text-ink-2 hover:bg-raised disabled:opacity-50"
        >
          {anyAdded ? "閉じる" : "あとで選ぶ"}
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={calendars === null || submitting || selected.size === 0}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-[10px] bg-accent px-5 text-sm font-bold whitespace-nowrap text-on-accent hover:opacity-90 disabled:opacity-40"
        >
          {submitting ? (
            <>
              <LoaderCircle aria-hidden className="size-4 animate-spin" />
              登録しています…（{progress.done}/{progress.total}）
            </>
          ) : (
            `選んだカレンダーを表示（${selected.size}件）`
          )}
        </button>
      </div>
    </dialog>
  );
}

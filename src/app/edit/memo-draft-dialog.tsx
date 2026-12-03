"use client";

import { StickyNote } from "lucide-react";
import { useEffect, useId, useRef, type SyntheticEvent } from "react";

import { useNow } from "@/lib/hooks/use-now";
import { relativeTimeLabel } from "@/lib/widgets/memo";

export type MemoDraftConflict = {
  widgetId: string;
  draft: { body: string; savedAt: string };
  server: { body: string; updatedAt: string } | null;
};

// device：この端末で打った内容、server：保存されている内容、null：あとで決める
export type MemoDraftChoice = "device" | "server" | null;

type Props = {
  conflict: MemoDraftConflict;
  onChoose: (choice: MemoDraftChoice) => void;
};

// この端末に保存できていないメモが残っていて、そのあとほかの端末でメモが変わっていたときに、どちらを使うか選んでもらう。
// ブラウザの dialog を showModal() で開く（Esc で閉じる、裏の画面は操作できない）
export function MemoDraftDialog({ conflict, onChoose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const now = useNow();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function close(event: SyntheticEvent<HTMLDialogElement>) {
    const dialog = event.currentTarget;
    const value = dialog.returnValue;
    // Esc で閉じたときは値が入らず、前の値が残るブラウザもあるので、読んだら空に戻す
    dialog.returnValue = "";
    onChoose(value === "device" || value === "server" ? value : null);
  }

  const timeOf = (iso: string) =>
    now ? relativeTimeLabel(new Date(iso), now) : null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onClose={close}
      className="m-auto w-[calc(100%-2rem)] max-w-160 rounded-2xl border border-line bg-card p-5 text-ink shadow-2xl backdrop:bg-black/60 sm:p-7"
    >
      <span
        aria-hidden
        className="grid size-12 place-items-center rounded-full bg-accent/15 text-accent-ink"
      >
        <StickyNote className="size-6" />
      </span>
      <h2 id={titleId} className="mt-5 text-xl font-bold">
        メモの内容を選んでください
      </h2>
      <p id={descriptionId} className="mt-2 text-sm leading-relaxed text-ink-2">
        この端末に、保存できていなかったメモが残っていました。そのあと、ほかの端末でメモが変わっています。どちらの内容を使いますか？選ばなかったほうの内容は消えます。
      </p>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Version
          label="この端末で打った内容"
          time={timeOf(conflict.draft.savedAt)}
          body={conflict.draft.body}
        />
        <Version
          label="保存されている内容"
          time={conflict.server ? timeOf(conflict.server.updatedAt) : null}
          body={conflict.server?.body ?? ""}
        />
      </div>

      {/* 狭い画面では、ボタンを縦に並べる（選ぶボタンを上、あとで決めるを下） */}
      <form
        method="dialog"
        className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end"
      >
        {/* どちらを選んでも片方が消えるので、最初は消えない「あとで決める」にフォーカスを置く */}
        <button
          type="submit"
          value=""
          autoFocus
          className="h-11 rounded-[10px] px-4 text-sm font-bold whitespace-nowrap text-ink-2 hover:bg-raised"
        >
          あとで決める
        </button>
        <button
          type="submit"
          value="server"
          className="h-11 rounded-[10px] border border-line px-5 text-sm font-bold whitespace-nowrap hover:bg-raised"
        >
          保存されている内容を使う
        </button>
        <button
          type="submit"
          value="device"
          className="h-11 rounded-[10px] bg-accent px-5 text-sm font-bold whitespace-nowrap text-on-accent hover:opacity-90"
        >
          この端末の内容を使う
        </button>
      </form>
    </dialog>
  );
}

function Version({
  label,
  time,
  body,
}: {
  label: string;
  time: string | null;
  body: string;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-xl bg-raised p-4">
      <h3 className="flex items-baseline justify-between gap-2 text-xs font-bold text-ink-2">
        {label}
        {time && <span className="font-normal text-ink-3">{time}</span>}
      </h3>
      <p className="max-h-48 overflow-y-auto text-sm leading-relaxed break-words whitespace-pre-wrap">
        {body || <span className="text-ink-3">（空）</span>}
      </p>
    </section>
  );
}

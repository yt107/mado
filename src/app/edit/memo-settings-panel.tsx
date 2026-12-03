"use client";

import { StickyNote } from "lucide-react";
import { useId } from "react";

import {
  MEMO_BODY_MAX,
  readMemoSettings,
  type MemoSettings,
} from "@/lib/widgets/memo";

import {
  ColorSwatches,
  FONT_SIZE_OPTIONS,
  PAPER_SWATCHES,
  PanelShell,
  Segmented,
} from "./panel-parts";

type Props = {
  settings: Record<string, unknown>;
  body: string;
  sizeLabel: string;
  onSettingsChange: (settings: MemoSettings) => void;
  onBodyChange: (body: string) => void;
  onClose: () => void;
};

// メモの設定（画面設計「ウィジェット設定（メモ）」）。本文は打つたびにボードに出て、少し待ってから保存する
export function MemoSettingsPanel({
  settings,
  body,
  sizeLabel,
  onSettingsChange,
  onBodyChange,
  onClose,
}: Props) {
  const s = readMemoSettings(settings);
  const id = useId();

  return (
    <PanelShell
      icon={StickyNote}
      iconColor="#c9a33d"
      title="メモの設定"
      subtitle={`${sizeLabel}・変更はすぐボードに反映`}
      onClose={onClose}
    >
      <div>
        <label
          htmlFor={`${id}-body`}
          className="mb-2 block text-xs font-bold text-ink-2"
        >
          本文
        </label>
        <textarea
          id={`${id}-body`}
          value={body}
          maxLength={MEMO_BODY_MAX}
          rows={8}
          aria-describedby={`${id}-count`}
          onChange={(event) => onBodyChange(event.target.value)}
          className="w-full resize-y rounded-[10px] border border-line bg-card p-3 leading-relaxed focus:border-accent"
        />
        <p id={`${id}-count`} className="mt-1 text-right text-xs text-ink-3">
          {body.length} / {MEMO_BODY_MAX}
        </p>
      </div>

      <Segmented
        legend="文字の大きさ"
        value={s.fontSize}
        options={FONT_SIZE_OPTIONS}
        onChange={(fontSize) => onSettingsChange({ ...s, fontSize })}
      />

      <ColorSwatches
        legend="背景"
        value={s.color}
        options={PAPER_SWATCHES}
        onChange={(color) => onSettingsChange({ ...s, color })}
      />
    </PanelShell>
  );
}

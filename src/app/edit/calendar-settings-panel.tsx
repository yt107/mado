"use client";

import {
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  Link,
  LoaderCircle,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useId, useState } from "react";

import { api } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { cx } from "@/lib/cx";
import {
  CALENDAR_COLOR_KEYS,
  CALENDAR_COLOR_LABELS,
  CALENDAR_COLORS,
  CALENDAR_NAME_MAX,
  CALENDAR_SUBSCRIPTIONS_MAX,
  GOOGLE_CALENDAR_SCOPES,
  googleCalendarCandidates,
  readCalendarSettings,
  readGoogleCalendar,
  type CalendarColor,
  type CalendarSettings,
  type CalendarSubscription,
  type CreateCalendarSubscriptionInput,
  type GoogleCalendarStatus,
} from "@/lib/widgets/calendar";

import {
  GoogleCalendarPickerDialog,
  type CreateCalendarResult,
} from "./google-calendar-picker-dialog";
import {
  FetchStatusText,
  isComposing,
  PanelShell,
  RefreshSelect,
  Segmented,
  Switch,
} from "./panel-parts";

export type GoogleCalendarPickerOffer = {
  // 今出してよいか（メモの下書きのダイアログが出ていない、編集の画面が見えている）
  canOpen: boolean;
  onCreate: (googleCalendarId: string) => Promise<CreateCalendarResult>;
  onCreated: (created: CalendarSubscription[]) => void;
  onSync?: () => Promise<CalendarSubscription[] | null>;
  onOpened?: () => void;
  onDone: () => void;
};

type Props = {
  settings: Record<string, unknown>;
  subscriptions: CalendarSubscription[];
  sizeLabel: string;
  userEmail: string;
  linkError?: string | null;
  googlePicker?: GoogleCalendarPickerOffer | null;
  onClearLinkError?: () => void;
  onSettingsChange: (settings: CalendarSettings) => void;
  // 登録できなかったときは、その理由を返す
  onAdd: (input: CreateCalendarSubscriptionInput) => Promise<string | null>;
  onUpdate: (
    subscriptionId: string,
    patch: { name?: string; color?: CalendarColor; visible?: boolean },
  ) => void;
  onDelete: (subscriptionId: string) => void;
  onClose: () => void;
};

// Google カレンダー連携が失敗したときの案内文
function linkErrorMessage(code: string, userEmail: string): string {
  const normalized = code.toLowerCase();
  if (normalized === "email_does_not_match") {
    return `ログインしている Google アカウント（${userEmail}）と同じアカウントを選んでください`;
  }
  if (normalized === "access_denied") {
    return "Google カレンダーの連携がキャンセルされました";
  }
  return "Google カレンダーとつなげませんでした。もう一度お試しください";
}

// カレンダーの設定（画面設計「ウィジェット設定（カレンダー）」）
export function CalendarSettingsPanel({
  settings,
  subscriptions,
  sizeLabel,
  userEmail,
  linkError = null,
  googlePicker = null,
  onClearLinkError,
  onSettingsChange,
  onAdd,
  onUpdate,
  onDelete,
  onClose,
}: Props) {
  const s = readCalendarSettings(settings);
  const id = useId();
  const [openId, setOpenId] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = subscriptions.length >= CALENDAR_SUBSCRIPTIONS_MAX;
  const looksLikeGoogleIcal = readGoogleCalendar(url.trim()) !== null;

  async function addIcal() {
    const value = url.trim();
    if (!value || adding) return;
    setAdding(true);
    setError(null);
    const message = await onAdd({ source: "ical", url: value });
    setAdding(false);
    if (message) {
      setError(message);
    } else {
      setUrl("");
    }
  }

  return (
    <PanelShell
      icon={CalendarDays}
      iconColor="#e5534b"
      title="カレンダーの設定"
      subtitle={`${sizeLabel}・変更はすぐボードに反映`}
      onClose={onClose}
    >
      <section aria-labelledby={`${id}-list`}>
        <h3 id={`${id}-list`} className="mb-2 text-xs font-bold text-ink-2">
          購読しているカレンダー
        </h3>
        {subscriptions.length === 0 ? (
          <p className="text-xs text-ink-3">まだありません</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {subscriptions.map((subscription) => (
              <SubscriptionRow
                key={subscription.id}
                subscription={subscription}
                open={openId === subscription.id}
                onToggle={() =>
                  setOpenId(openId === subscription.id ? null : subscription.id)
                }
                onUpdate={(patch) => onUpdate(subscription.id, patch)}
                onDelete={() => onDelete(subscription.id)}
              />
            ))}
          </ul>
        )}
      </section>

      <GoogleCalendarSection
        userEmail={userEmail}
        subscriptions={subscriptions}
        full={full}
        linkError={linkError}
        googlePicker={googlePicker}
        onClearLinkError={onClearLinkError}
        onAdd={(googleCalendarId) =>
          onAdd({ source: "google", googleCalendarId })
        }
      />

      <section aria-labelledby={`${id}-add`}>
        <h3 id={`${id}-add`} className="mb-2 text-xs font-bold text-ink-2">
          iCal の URL で追加（Google 以外など）
        </h3>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Link
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3"
            />
            <input
              type="url"
              inputMode="url"
              value={url}
              disabled={full || adding}
              aria-label="iCal の URL"
              aria-describedby={`${id}-help ${id}-error`}
              placeholder={
                full
                  ? `${CALENDAR_SUBSCRIPTIONS_MAX}個まで登録できます`
                  : "iCal の URL"
              }
              onChange={(event) => setUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !isComposing(event)) {
                  event.preventDefault();
                  void addIcal();
                }
              }}
              className="h-10 w-full rounded-[10px] border border-line bg-card pr-3 pl-9 placeholder:text-ink-3"
            />
          </div>
          <button
            type="button"
            onClick={() => void addIcal()}
            disabled={full || adding || url.trim() === ""}
            className="flex h-10 shrink-0 items-center gap-1 rounded-[10px] border border-line bg-card px-3 font-bold hover:bg-raised disabled:opacity-50"
          >
            {adding ? (
              <LoaderCircle aria-hidden className="size-4 animate-spin" />
            ) : (
              <Plus aria-hidden className="size-4" />
            )}
            追加
          </button>
        </div>
        {looksLikeGoogleIcal && (
          <p className="mt-2 flex gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-2 text-xs leading-relaxed text-ink-2">
            <Info
              aria-hidden
              className="mt-0.5 size-3.5 shrink-0 text-accent-ink"
            />
            Google カレンダーは、上の「Google
            カレンダー」から連携するとより安定して表示できます（このまま iCal
            でも追加できます）。
          </p>
        )}
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-1.5 text-xs text-danger"
        >
          {error}
        </p>
        <p
          id={`${id}-help`}
          className="mt-1 flex gap-1.5 text-xs leading-relaxed text-ink-3"
        >
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          iCloud などの iCal URL に対応しています。URL
          は暗号化して保存し、あとから画面には出しません。
        </p>
        <GoogleCalendarGuide />
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-bold text-ink-2">表示する内容</h3>
        <Switch
          label="月表示"
          checked={s.showMonth}
          onChange={(showMonth) => onSettingsChange({ ...s, showMonth })}
        />
        <Switch
          label="今日の予定"
          checked={s.showToday}
          onChange={(showToday) => onSettingsChange({ ...s, showToday })}
        />
        <Switch
          label="明日の予定"
          checked={s.showTomorrow}
          onChange={(showTomorrow) => onSettingsChange({ ...s, showTomorrow })}
        />
        <Switch
          label="これからの予定"
          checked={s.showUpcoming}
          onChange={(showUpcoming) => onSettingsChange({ ...s, showUpcoming })}
        />
        <p className="flex gap-1.5 text-xs leading-relaxed text-ink-3">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          1×1
          では、今日の予定だけを出します。今日の予定を切ると、月表示になります。
        </p>
      </section>

      <Segmented
        legend="週の始まり"
        value={s.weekStart}
        options={[
          ["sunday", "日曜日"],
          ["monday", "月曜日"],
        ]}
        onChange={(weekStart) => onSettingsChange({ ...s, weekStart })}
      />

      <RefreshSelect
        value={s.refreshMinutes}
        onChange={(refreshMinutes) =>
          onSettingsChange({ ...s, refreshMinutes })
        }
      />

      <p className="flex gap-1.5 text-xs leading-relaxed text-ink-3">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        表示モードでは、カレンダーを押すと Google
        カレンダーを新しいタブで開きます（Google
        カレンダーを登録しているときだけ）。
      </p>
    </PanelShell>
  );
}

// Google カレンダー連携（OAuth）の一覧と「つなぐ」ボタン
const GOOGLE_PERMISSIONS_URL = "https://myaccount.google.com/permissions";

type GoogleSectionState =
  | { kind: "loading" }
  | { kind: "ready"; data: GoogleCalendarStatus }
  | { kind: "error"; message: string };

// 開発時の Strict Mode などで同じ瞬間に重複して GET しないよう、進行中の1件だけ共有する
let inflightGoogleCalendarStatus: Promise<GoogleSectionState> | null = null;

function fetchGoogleCalendarStatus(): Promise<GoogleSectionState> {
  if (inflightGoogleCalendarStatus) return inflightGoogleCalendarStatus;
  const run = (async (): Promise<GoogleSectionState> => {
    try {
      const res = await api["google-calendar"].calendars.$get();
      if (!res.ok) {
        return {
          kind: "error",
          message: "Google カレンダーの一覧を読み込めませんでした",
        };
      }
      const data = (await res.json()) as GoogleCalendarStatus;
      return { kind: "ready", data };
    } catch {
      return {
        kind: "error",
        message: "通信できませんでした。時間をおいてお試しください",
      };
    }
  })();
  const tracked = run.finally(() => {
    if (inflightGoogleCalendarStatus === tracked) {
      inflightGoogleCalendarStatus = null;
    }
  });
  inflightGoogleCalendarStatus = tracked;
  return tracked;
}

function GoogleCalendarSection({
  userEmail,
  subscriptions,
  full,
  linkError,
  googlePicker,
  onClearLinkError,
  onAdd,
}: {
  userEmail: string;
  subscriptions: CalendarSubscription[];
  full: boolean;
  linkError: string | null;
  googlePicker: GoogleCalendarPickerOffer | null;
  onClearLinkError?: () => void;
  onAdd: (googleCalendarId: string) => Promise<string | null>;
}) {
  const id = useId();
  const [state, setState] = useState<GoogleSectionState>({ kind: "loading" });
  const [pickerUnavailable, setPickerUnavailable] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    setActionError(null);
    setState(await fetchGoogleCalendarStatus());
  }, []);

  const reportInitialStatus = useEffectEvent((next: GoogleSectionState) => {
    if (!googlePicker) return;
    const pickable =
      next.kind === "ready" &&
      subscriptions.length < CALENDAR_SUBSCRIPTIONS_MAX &&
      googleCalendarCandidates(next.data, subscriptions).length > 0;
    if (!pickable) {
      setPickerUnavailable(true);
      googlePicker.onDone();
    }
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      const next = await fetchGoogleCalendarStatus();
      if (!active) return;
      setState(next);
      reportInitialStatus(next);
    })();
    return () => {
      active = false;
    };
  }, []);

  async function connect() {
    if (connecting) return;
    setConnecting(true);
    setActionError(null);
    onClearLinkError?.();
    const { error } = await authClient.linkSocial({
      provider: "google",
      scopes: [...GOOGLE_CALENDAR_SCOPES],
      callbackURL: "/edit?panel=calendar&linked=google",
      errorCallbackURL: "/edit?panel=calendar",
      // access_type=offline と prompt=consent で、リフレッシュトークンを確実にもらう。
      // login_hint で、ログイン中のアカウントを最初に選びやすくする
      additionalParams: {
        access_type: "offline",
        prompt: "consent",
        login_hint: userEmail,
      },
    });
    if (error) {
      setActionError(
        "Google カレンダーの連携を始められませんでした。もう一度お試しください",
      );
      setConnecting(false);
    }
  }

  async function addCalendar(googleCalendarId: string) {
    if (addingId || full) return;
    setAddingId(googleCalendarId);
    setActionError(null);
    const message = await onAdd(googleCalendarId);
    setAddingId(null);
    if (message) {
      setActionError(message);
    }
  }

  const registeredIds = new Set(
    subscriptions
      .filter((s) => s.source === "google" && s.googleCalendarId)
      .map((s) => s.googleCalendarId),
  );

  return (
    <section aria-labelledby={`${id}-google`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 id={`${id}-google`} className="text-xs font-bold text-ink-2">
          Google カレンダー
        </h3>
        {state.kind === "ready" && state.data.status === "connected" && (
          <button
            type="button"
            onClick={() => void load()}
            className="flex items-center gap-1 rounded px-1 py-0.5 text-[0.6875rem] text-ink-3 hover:text-ink"
          >
            <RefreshCw aria-hidden className="size-3" />
            更新
          </button>
        )}
      </div>

      {linkError && (
        <p
          role="alert"
          className="mb-2.5 flex gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 text-xs leading-relaxed text-danger"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {linkErrorMessage(linkError, userEmail)}
        </p>
      )}

      {state.kind === "loading" && (
        <p className="flex items-center gap-2 rounded-lg border border-line bg-card px-3 py-2.5 text-xs text-ink-3">
          <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
          連携の状態を確認しています…
        </p>
      )}

      {state.kind === "error" && (
        <div className="rounded-lg border border-line bg-card p-3 text-xs">
          <p role="alert" className="text-danger">
            {state.message}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-2 inline-flex items-center gap-1 font-bold text-ink underline underline-offset-2"
          >
            <RefreshCw aria-hidden className="size-3" />
            もう一度読み込む
          </button>
        </div>
      )}

      {state.kind === "ready" && state.data.status !== "connected" && (
        <div className="flex flex-col gap-2">
          {state.data.status === "missing_scopes" && (
            <p
              role="alert"
              className="flex gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 text-xs leading-relaxed text-danger"
            >
              <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              カレンダーの一覧と予定の両方にチェックを入れて、もう一度つなぎ直してください。
            </p>
          )}
          {state.data.status === "reauth_required" && (
            <p
              role="alert"
              className="flex gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 text-xs leading-relaxed text-danger"
            >
              <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              Google
              カレンダーの連携が切れました。もう一度つなぎ直してください。
            </p>
          )}
          <button
            type="button"
            onClick={() => void connect()}
            disabled={connecting}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-card px-3 text-sm font-bold hover:bg-raised disabled:opacity-50"
          >
            {connecting ? (
              <LoaderCircle aria-hidden className="size-4 animate-spin" />
            ) : (
              <CalendarDays aria-hidden className="size-4 text-[#e5534b]" />
            )}
            {state.data.status === "not_connected"
              ? "Google カレンダーとつなぐ"
              : "Google カレンダーをつなぎ直す"}
          </button>
          <p className="flex gap-1.5 text-xs leading-relaxed text-ink-3">
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            予定の読み取りだけを行います。Google
            の画面で「確認されていません」と出たときは、「詳細」→「…（安全ではないページ）に移動」から進めます。
          </p>
        </div>
      )}

      {state.kind === "ready" && state.data.status === "connected" && (
        <div className="flex flex-col gap-2">
          {state.data.calendars.length === 0 ? (
            <p className="text-xs text-ink-3">
              選べるカレンダーが見つかりませんでした
            </p>
          ) : (
            <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-line bg-card p-1.5">
              {state.data.calendars.map((calendar) => {
                const registered = registeredIds.has(calendar.id);
                const busy = addingId === calendar.id;
                return (
                  <li
                    key={calendar.id}
                    className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-medium">
                        {calendar.name}
                      </span>
                      {calendar.primary && (
                        <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[0.625rem] text-ink-3">
                          メイン
                        </span>
                      )}
                    </div>
                    {registered ? (
                      <span className="flex shrink-0 items-center gap-1 text-[0.6875rem] text-ink-3">
                        <Check aria-hidden className="size-3.5" />
                        登録済み
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void addCalendar(calendar.id)}
                        disabled={full || addingId !== null}
                        className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-line px-2 text-xs font-bold hover:bg-raised disabled:opacity-50"
                      >
                        {busy ? (
                          <LoaderCircle
                            aria-hidden
                            className="size-3 animate-spin"
                          />
                        ) : (
                          <Plus aria-hidden className="size-3" />
                        )}
                        追加
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {full && (
            <p className="text-xs text-ink-3">
              カレンダーは{CALENDAR_SUBSCRIPTIONS_MAX}個まで登録できます
            </p>
          )}
          <p className="text-[0.6875rem] leading-relaxed text-ink-3">
            連携の許可を取り消すときは、
            <a
              href={GOOGLE_PERMISSIONS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-ink-2 underline underline-offset-2 hover:text-ink"
            >
              Google アカウントの設定
              <ExternalLink aria-hidden className="size-2.5" />
              <span className="sr-only">（新しいタブで開く）</span>
            </a>
            から解除できます。
          </p>
        </div>
      )}

      {actionError && (
        <p role="alert" className="mt-1.5 text-xs text-danger">
          {actionError}
        </p>
      )}

      {googlePicker?.canOpen &&
        !pickerUnavailable &&
        state.kind !== "error" &&
        !(state.kind === "ready" && state.data.status !== "connected") && (
          <GoogleCalendarPickerDialog
            calendars={state.kind === "ready" ? state.data.calendars : null}
            subscriptions={subscriptions}
            onCreate={googlePicker.onCreate}
            onCreated={googlePicker.onCreated}
            onSync={googlePicker.onSync}
            onOpened={googlePicker.onOpened}
            onDone={googlePicker.onDone}
          />
        )}
    </section>
  );
}

// Google カレンダーの iCal の URL の取り方。ふだんは閉じておき、押すと開く。
// 名前は Google のヘルプ（カレンダーをパソコン上のプログラムと同期する）に合わせる
const GOOGLE_CALENDAR_HELP_URL =
  "https://support.google.com/calendar/answer/37648?hl=ja";

function GoogleCalendarGuide() {
  return (
    <details className="group mt-2 rounded-lg border border-line bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 transition-transform group-open:rotate-90"
        />
        iCal の URL の取り方（Google カレンダーの例）
      </summary>
      <div className="flex flex-col gap-2.5 border-t border-line px-3 py-2.5 text-xs leading-relaxed text-ink-2">
        <ol className="flex list-decimal flex-col gap-1 pl-4">
          <li>
            パソコンで Google
            カレンダーを開き、右上の設定アイコンから「設定」を開く
          </li>
          <li>左の「マイカレンダーの設定」で、カレンダーの名前を押す</li>
          <li>
            「カレンダーの統合」にある「iCal 形式の非公開 URL」をコピーする
          </li>
          <li>上の欄に貼り付けて「追加」を押す</li>
        </ol>
        <ul className="flex list-disc flex-col gap-1 pl-4 text-ink-3">
          <li>
            この URL
            を知っている人は、予定を見られます。ほかの人には教えないでください
          </li>
          <li>
            知られてしまったときは、同じ画面の「リセット」で URL
            を作り直せます。そのあと、新しい URL を登録し直してください
          </li>
          <li>
            仕事や学校のアカウントで見つからないときは、管理者が共有の設定を変えている可能性があります
          </li>
        </ul>
        <a
          href={GOOGLE_CALENDAR_HELP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 self-start text-ink-2 underline underline-offset-2 hover:text-ink"
        >
          Google のヘルプ
          <ExternalLink aria-hidden className="size-3" />
          <span className="sr-only">（新しいタブで開く）</span>
        </a>
      </div>
    </details>
  );
}

function SubscriptionRow({
  subscription,
  open,
  onToggle,
  onUpdate,
  onDelete,
}: {
  subscription: CalendarSubscription;
  open: boolean;
  onToggle: () => void;
  onUpdate: (patch: {
    name?: string;
    color?: CalendarColor;
    visible?: boolean;
  }) => void;
  onDelete: () => void;
}) {
  return (
    <li
      className={cx(
        "rounded-lg border bg-card",
        subscription.lastError ? "border-danger/60" : "border-line",
      )}
    >
      <div className="flex items-center gap-2.5 py-2 pr-1 pl-3">
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: CALENDAR_COLORS[subscription.color] }}
        />
        <div
          className={cx(
            "min-w-0 flex-1",
            !subscription.visible && "text-ink-3",
          )}
        >
          <div className="flex items-center gap-1.5">
            <p className="truncate font-medium">{subscription.name}</p>
            {subscription.source === "google" && (
              <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[0.625rem] text-ink-3">
                Google
              </span>
            )}
          </div>
          <p className="truncate text-[0.6875rem] text-ink-3">
            {!subscription.visible ? (
              "非表示"
            ) : (
              <FetchStatusText
                lastFetchedAt={subscription.lastFetchedAt}
                lastError={subscription.lastError}
              />
            )}
          </p>
        </div>
        <button
          type="button"
          aria-pressed={subscription.visible}
          aria-label={`「${subscription.name}」を表示する`}
          title={subscription.visible ? "表示中" : "非表示"}
          onClick={() => onUpdate({ visible: !subscription.visible })}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-raised hover:text-ink"
        >
          {subscription.visible ? (
            <Eye aria-hidden className="size-4" />
          ) : (
            <EyeOff aria-hidden className="size-4" />
          )}
        </button>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`「${subscription.name}」の名前・色・削除`}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-raised hover:text-ink"
        >
          <Ellipsis aria-hidden className="size-4" />
        </button>
      </div>

      {open && (
        <div className="flex flex-col gap-3 border-t border-line px-3 py-3">
          <input
            type="text"
            defaultValue={subscription.name}
            maxLength={CALENDAR_NAME_MAX}
            aria-label="カレンダーの名前"
            // 名前は、入力欄から離れたときか Enter で保存する
            onBlur={(event) => {
              const name = event.target.value.trim();
              if (name && name !== subscription.name) {
                onUpdate({ name });
              } else {
                event.target.value = subscription.name;
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !isComposing(event)) {
                event.currentTarget.blur();
              }
            }}
            className="h-9 rounded-lg border border-line bg-surface px-2.5"
          />
          <fieldset>
            <legend className="sr-only">色</legend>
            <div className="flex flex-wrap gap-1.5">
              {CALENDAR_COLOR_KEYS.map((color) => (
                <label key={color} className="cursor-pointer">
                  <input
                    type="radio"
                    name={`color-${subscription.id}`}
                    value={color}
                    checked={subscription.color === color}
                    onChange={() => onUpdate({ color })}
                    aria-label={CALENDAR_COLOR_LABELS[color]}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden
                    className="grid size-6 place-items-center rounded-full text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
                    style={{ backgroundColor: CALENDAR_COLORS[color] }}
                  >
                    {subscription.color === color && (
                      <Check className="size-3.5" strokeWidth={3} />
                    )}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <button
            type="button"
            onClick={onDelete}
            className="flex items-center gap-1.5 self-start rounded-lg px-1 py-1 text-xs text-danger hover:underline"
          >
            <Trash2 aria-hidden className="size-3.5" />
            登録をやめる
          </button>
        </div>
      )}
    </li>
  );
}

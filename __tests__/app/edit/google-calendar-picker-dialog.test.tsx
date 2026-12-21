import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import {
  GoogleCalendarPickerDialog,
  type CreateCalendarResult,
} from "@/app/edit/google-calendar-picker-dialog";
import type {
  CalendarSubscription,
  GoogleCalendarListItem,
} from "@/lib/widgets/calendar";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

afterAll(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function pressEscape(dialog: HTMLDialogElement): boolean {
  const event = new Event("cancel", { cancelable: true });
  dialog.dispatchEvent(event);
  if (!event.defaultPrevented) {
    dialog.close();
  }
  return event.defaultPrevented;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function makeSub(
  id: string,
  googleCalendarId: string,
  name: string,
): CalendarSubscription {
  return {
    id,
    source: "google",
    googleCalendarId,
    name,
    color: "blue",
    visible: true,
    lastFetchedAt: null,
    lastError: null,
  };
}

function makeIcalSub(index: number): CalendarSubscription {
  return {
    id: `ical-${index}`,
    source: "ical",
    googleCalendarId: null,
    name: `iCal ${index}`,
    color: "green",
    visible: true,
    lastFetchedAt: null,
    lastError: null,
  };
}

const SAMPLE_CALENDARS: GoogleCalendarListItem[] = [
  { id: "main@example.com", name: "仕事", primary: true },
  {
    id: "holiday@group.v.calendar.google.com",
    name: "日本の祝日",
    primary: false,
  },
  { id: "family@group.calendar.google.com", name: "家族", primary: false },
];

function DialogHarness({
  calendars,
  initialSubscriptions = [],
  onCreate,
  onCreatedSpy,
  onSync,
  onDone,
}: {
  calendars: GoogleCalendarListItem[] | null;
  initialSubscriptions?: CalendarSubscription[];
  onCreate: (googleCalendarId: string) => Promise<CreateCalendarResult>;
  onCreatedSpy: (created: CalendarSubscription[]) => void;
  onSync?: () => Promise<CalendarSubscription[] | null>;
  onDone: () => void;
}) {
  const [subscriptions, setSubscriptions] =
    useState<CalendarSubscription[]>(initialSubscriptions);
  return (
    <GoogleCalendarPickerDialog
      calendars={calendars}
      subscriptions={subscriptions}
      onCreate={onCreate}
      onCreated={(created) => {
        onCreatedSpy(created);
        setSubscriptions((current) => [...current, ...created]);
      }}
      onSync={
        onSync
          ? async () => {
              const synced = await onSync();
              if (synced) setSubscriptions(synced);
              return synced;
            }
          : undefined
      }
      onDone={onDone}
    />
  );
}

describe("GoogleCalendarPickerDialog", () => {
  test("calendars が null のあいだはスピナーを出し、「あとで選ぶ」で onDone が1回呼ばれる", () => {
    const onDone = vi.fn();
    render(
      <DialogHarness
        calendars={null}
        onCreate={vi.fn()}
        onCreatedSpy={vi.fn()}
        onDone={onDone}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(screen.getByText(/カレンダーの一覧を読み込んでいます/)).toBeTruthy();

    const submit = screen.getByRole("button", {
      name: "選んだカレンダーを表示（0件）",
    });
    expect((submit as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "あとで選ぶ" }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test("読み込み後は primary だけが初期チェック済みで、選択件数と残り枠を表示する", () => {
    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={vi.fn()}
        onCreatedSpy={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    expect(checkboxes[0]?.checked).toBe(true);
    expect(checkboxes[1]?.checked).toBe(false);
    expect(checkboxes[2]?.checked).toBe(false);

    expect(
      screen.getByText("1件を選択中・あと10件まで追加できます"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "選んだカレンダーを表示（1件）" }),
    ).toBeTruthy();
  });

  test("残り枠に達すると未選択のチェックボックスが無効になり、上限の案内が出る", () => {
    const existing = Array.from({ length: 8 }, (_, i) => makeIcalSub(i));
    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        initialSubscriptions={existing}
        onCreate={vi.fn()}
        onCreatedSpy={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    expect(checkboxes[0]?.checked).toBe(true);
    expect(checkboxes[1]?.disabled).toBe(false);
    expect(checkboxes[2]?.disabled).toBe(false);

    // 2件目を選ぶと残り枠（2件）に達する
    fireEvent.click(checkboxes[1]!);

    expect(checkboxes[2]?.disabled).toBe(true);
    expect(screen.getByText(/追加できる上限です/)).toBeTruthy();
  });

  test("複数選択したときは1件ずつ直列に登録し、成功分をまとめて1回だけ反映して閉じる", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const d2 = deferred<CreateCalendarResult>();
    const d3 = deferred<CreateCalendarResult>();
    const queue = [d1.promise, d2.promise, d3.promise];
    const onCreate = vi.fn(() => queue.shift()!);
    const onCreatedSpy = vi.fn();
    const onDone = vi.fn();

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={onCreatedSpy}
        onDone={onDone}
      />,
    );

    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(checkboxes[2]!);

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（3件）" }),
    );

    // 1件目が終わるまで2件目は送らない
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenNthCalledWith(1, "main@example.com");

    const sub1 = makeSub("sub-1", "main@example.com", "仕事");
    const sub2 = makeSub(
      "sub-2",
      "holiday@group.v.calendar.google.com",
      "日本の祝日",
    );
    const sub3 = makeSub("sub-3", "family@group.calendar.google.com", "家族");

    await act(async () => {
      d1.resolve({ ok: true, subscription: sub1 });
    });
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(onCreate).toHaveBeenNthCalledWith(
      2,
      "holiday@group.v.calendar.google.com",
    );
    expect(onCreatedSpy).not.toHaveBeenCalled();

    await act(async () => {
      d2.resolve({ ok: true, subscription: sub2 });
    });
    expect(onCreate).toHaveBeenCalledTimes(3);
    expect(onCreate).toHaveBeenNthCalledWith(
      3,
      "family@group.calendar.google.com",
    );

    await act(async () => {
      d3.resolve({ ok: true, subscription: sub3 });
    });

    expect(onCreatedSpy).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).toHaveBeenCalledWith([sub1, sub2, sub3]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test("一部だけ失敗したときは成功分を反映し、失敗分だけ選択を残して再試行できる", async () => {
    const sub1 = makeSub("sub-1", "main@example.com", "仕事");
    const sub2 = makeSub(
      "sub-2",
      "holiday@group.v.calendar.google.com",
      "日本の祝日",
    );
    const sub3 = makeSub("sub-3", "family@group.calendar.google.com", "家族");

    const onCreate = vi
      .fn<(id: string) => Promise<CreateCalendarResult>>()
      .mockResolvedValueOnce({ ok: true, subscription: sub1 })
      .mockResolvedValueOnce({
        ok: false,
        message: "このカレンダーは読み込めませんでした",
        stopRemaining: false,
      })
      .mockResolvedValueOnce({ ok: true, subscription: sub3 })
      // 再試行で成功する
      .mockResolvedValueOnce({ ok: true, subscription: sub2 });
    const onCreatedSpy = vi.fn();
    const onDone = vi.fn();

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={onCreatedSpy}
        onDone={onDone}
      />,
    );

    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(checkboxes[2]!);

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（3件）" }),
    );

    await vi.waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });

    expect(onCreatedSpy).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).toHaveBeenCalledWith([sub1, sub3]);
    expect(onDone).not.toHaveBeenCalled();

    // まとめエラーと行エラー、登録済み2件、再試行用の主ボタン、副ボタン「閉じる」
    expect(screen.getByRole("alert").textContent).toContain(
      "2件を登録しました。1件は登録できませんでした",
    );
    expect(
      screen.getByText("このカレンダーは読み込めませんでした"),
    ).toBeTruthy();
    expect(screen.getAllByText("登録済み")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "閉じる" })).toBeTruthy();

    const retryButton = screen.getByRole("button", {
      name: "選んだカレンダーを表示（1件）",
    });
    fireEvent.click(retryButton);

    await vi.waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    expect(onCreate).toHaveBeenNthCalledWith(
      4,
      "holiday@group.v.calendar.google.com",
    );
    expect(onCreatedSpy).toHaveBeenCalledTimes(2);
    expect(onCreatedSpy).toHaveBeenNthCalledWith(2, [sub2]);
  });

  test("stopRemaining が true の失敗では残りを送らずに止まり、選択を残す", async () => {
    const onCreate = vi
      .fn<(id: string) => Promise<CreateCalendarResult>>()
      .mockResolvedValueOnce({
        ok: false,
        message: "通信できませんでした。時間をおいてお試しください",
        stopRemaining: true,
      });
    const onCreatedSpy = vi.fn();
    const onDone = vi.fn();

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={onCreatedSpy}
        onDone={onDone}
      />,
    );

    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(checkboxes[2]!);

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（3件）" }),
    );

    await vi.waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "選んだカレンダーを表示（3件）" }),
    ).toBeTruthy();
  });

  test("送信中の Esc は取り消され、待機中の Esc では閉じる", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const onCreate = vi.fn(() => d1.promise);
    const onDone = vi.fn();

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={vi.fn()}
        onDone={onDone}
      />,
    );

    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（1件）" }),
    );

    expect(pressEscape(dialog)).toBe(true);
    expect(dialog.open).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "あとで選ぶ" })
        .disabled,
    ).toBe(true);
    expect(onDone).not.toHaveBeenCalled();

    // 失敗で待機に戻したあと、Esc で閉じられる
    await act(async () => {
      d1.resolve({
        ok: false,
        message: "登録できませんでした",
        stopRemaining: true,
      });
    });

    expect(pressEscape(dialog)).toBe(false);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test("送信中にダイアログが強制的に閉じられたときは進行中の1件だけ待って反映・完了する", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const onCreate = vi.fn(() => d1.promise);
    const onCreatedSpy = vi.fn();
    const onDone = vi.fn();

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={onCreatedSpy}
        onDone={onDone}
      />,
    );

    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（2件）" }),
    );
    expect(onCreate).toHaveBeenCalledTimes(1);

    // cancel を経由せず close() が直接呼ばれた状況（Chrome の連続 Esc など）
    act(() => {
      dialog.close();
    });
    expect(onDone).not.toHaveBeenCalled();

    const sub1 = makeSub("sub-1", "main@example.com", "仕事");
    await act(async () => {
      d1.resolve({ ok: true, subscription: sub1 });
    });

    // 2件目は送られず、1件目の成功分を反映して完了する
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).toHaveBeenCalledWith([sub1]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test("主ボタンを続けて2回押しても二重に送信されない", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const onCreate = vi.fn(() => d1.promise);

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    const submit = screen.getByRole("button", {
      name: "選んだカレンダーを表示（1件）",
    });
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(onCreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      d1.resolve({
        ok: true,
        subscription: makeSub("sub-1", "main@example.com", "仕事"),
      });
    });
  });

  test("実ブラウザ同様に close イベントが非同期で届くあいだに1件目が返っても、2件目は送らず onDone は1回だけ呼ばれる", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const onCreate = vi.fn(() => d1.promise);
    const onCreatedSpy = vi.fn();
    const onDone = vi.fn();

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={onCreatedSpy}
        onDone={onDone}
      />,
    );

    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（2件）" }),
    );
    expect(onCreate).toHaveBeenCalledTimes(1);

    // HTML Standard どおり open だけ先に false になり、close イベントはあとから届く状況を再現
    let dispatchPendingClose!: () => void;
    dialog.close = function (this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      dispatchPendingClose = () => this.dispatchEvent(new Event("close"));
    };

    act(() => {
      dialog.close();
    });
    expect(dialog.open).toBe(false);

    const sub1 = makeSub("sub-1", "main@example.com", "仕事");
    await act(async () => {
      d1.resolve({ ok: true, subscription: sub1 });
    });

    // close イベントが届く前でも2件目は送られず、1件目だけ反映される
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).toHaveBeenCalledWith([sub1]);
    expect(onDone).toHaveBeenCalledTimes(1);

    // あとから close イベントが届いても onDone は二度呼ばれない
    act(() => {
      dispatchPendingClose();
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test("送信中にアンマウントされたときは直ちに完了を伝え、進行中の1件だけ反映して残りは送らない", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const onCreate = vi.fn(() => d1.promise);
    const onCreatedSpy = vi.fn();
    const onDone = vi.fn();

    const { unmount } = render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={onCreatedSpy}
        onDone={onDone}
      />,
    );

    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（2件）" }),
    );
    expect(onCreate).toHaveBeenCalledTimes(1);

    // 画面幅が md 未満になってアンマウントされた想定
    unmount();
    expect(onDone).toHaveBeenCalledTimes(1);

    const sub1 = makeSub("sub-1", "main@example.com", "仕事");
    await act(async () => {
      d1.resolve({ ok: true, subscription: sub1 });
    });

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).toHaveBeenCalledTimes(1);
    expect(onCreatedSpy).toHaveBeenCalledWith([sub1]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test("2件目で例外が起きても固まらず、1件目を反映して同期し、ボタンと Esc が復帰する", async () => {
    const sub1 = makeSub("sub-1", "main@example.com", "仕事");
    const onCreate = vi
      .fn<(id: string) => Promise<CreateCalendarResult>>()
      .mockResolvedValueOnce({ ok: true, subscription: sub1 })
      .mockRejectedValueOnce(new Error("Unexpected end of JSON input"));
    const onCreatedSpy = vi.fn();
    const onSync = vi.fn().mockResolvedValue([sub1]);
    const onDone = vi.fn();

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={onCreatedSpy}
        onSync={onSync}
        onDone={onDone}
      />,
    );

    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（2件）" }),
    );

    await vi.waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });

    expect(onCreatedSpy).toHaveBeenCalledWith([sub1]);
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "閉じる" })
        .disabled,
    ).toBe(false);
    expect(pressEscape(dialog)).toBe(false);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test("409 や応答ロストで needsSync が返ると再同期し、サーバー上ですでに登録済みなら反映して閉じる", async () => {
    const sub1 = makeSub("sub-1", "main@example.com", "仕事");
    const onCreate = vi
      .fn<(id: string) => Promise<CreateCalendarResult>>()
      .mockResolvedValueOnce({
        ok: false,
        message: "このカレンダーはすでに登録されています",
        stopRemaining: false,
        needsSync: true,
      });
    const onSync = vi.fn().mockResolvedValue([sub1]);
    const onDone = vi.fn();

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={vi.fn()}
        onSync={onSync}
        onDone={onDone}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（1件）" }),
    );

    await vi.waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    expect(onSync).toHaveBeenCalledTimes(1);
  });

  test("表示中に残り枠が減ると選択数も残り枠までに補正される", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const onCreate = vi.fn(() => d1.promise);
    const onCreated = vi.fn();

    const { rerender } = render(
      <GoogleCalendarPickerDialog
        calendars={SAMPLE_CALENDARS}
        subscriptions={Array.from({ length: 7 }, (_, i) => makeIcalSub(i))}
        onCreate={onCreate}
        onCreated={onCreated}
        onDone={vi.fn()}
      />,
    );

    // 残り3件の状態で2件選択する
    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);
    expect(
      screen.getByRole("button", { name: "選んだカレンダーを表示（2件）" }),
    ).toBeTruthy();

    // ボード再取得で他端末の購読が増え、残り枠が1件になった
    rerender(
      <GoogleCalendarPickerDialog
        calendars={SAMPLE_CALENDARS}
        subscriptions={Array.from({ length: 9 }, (_, i) => makeIcalSub(i))}
        onCreate={onCreate}
        onCreated={onCreated}
        onDone={vi.fn()}
      />,
    );

    // 選択は1件に補正され、送信しても1件しか送られない
    expect(
      screen.getByRole("button", { name: "選んだカレンダーを表示（1件）" }),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（1件）" }),
    );
    expect(onCreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      d1.resolve({
        ok: true,
        subscription: makeSub("sub-1", "main@example.com", "仕事"),
      });
    });
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  test("送信途中にボード再取得で成功済みの購読が subscriptions に入っても残り枠を二重に引かない", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const d2 = deferred<CreateCalendarResult>();
    const queue = [d1.promise, d2.promise];
    const onCreate = vi.fn(() => queue.shift()!);
    const onCreated = vi.fn();
    const existing = Array.from({ length: 7 }, (_, i) => makeIcalSub(i));

    const { rerender } = render(
      <GoogleCalendarPickerDialog
        calendars={SAMPLE_CALENDARS}
        subscriptions={existing}
        onCreate={onCreate}
        onCreated={onCreated}
        onDone={vi.fn()}
      />,
    );

    // 残り3件の状態で2件選んで送信開始
    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（2件）" }),
    );

    // 1件目が成功し createdIds に載った状態で、2件目が進行中
    const sub1 = makeSub("sub-1", "main@example.com", "仕事");
    await act(async () => {
      d1.resolve({ ok: true, subscription: sub1 });
    });
    expect(onCreate).toHaveBeenCalledTimes(2);

    // ボード再取得により sub1 がすでに subscriptions に入った（7 + 1 = 8件 → 残り2件）
    rerender(
      <GoogleCalendarPickerDialog
        calendars={SAMPLE_CALENDARS}
        subscriptions={[...existing, sub1]}
        onCreate={onCreate}
        onCreated={onCreated}
        onDone={vi.fn()}
      />,
    );

    // createdIds と subscriptions で二重に引かれず、残り2件として扱われる
    expect(
      screen.getByText("1件を選択中・あと2件まで追加できます"),
    ).toBeTruthy();

    await act(async () => {
      d2.resolve({
        ok: true,
        subscription: makeSub(
          "sub-2",
          "holiday@group.v.calendar.google.com",
          "日本の祝日",
        ),
      });
    });
  });

  test("読み込み中に「あとで選ぶ」へフォーカスがあっても読み込み完了で登録ボタンへ奪わず、進捗は処理件数で読み上げる", async () => {
    const d1 = deferred<CreateCalendarResult>();
    const onCreate = vi.fn(() => d1.promise);

    const { rerender } = render(
      <GoogleCalendarPickerDialog
        calendars={null}
        subscriptions={[]}
        onCreate={onCreate}
        onCreated={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    const laterButton = screen.getByRole("button", { name: "あとで選ぶ" });
    laterButton.focus();
    expect(document.activeElement).toBe(laterButton);

    rerender(
      <GoogleCalendarPickerDialog
        calendars={SAMPLE_CALENDARS}
        subscriptions={[]}
        onCreate={onCreate}
        onCreated={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    // 「あとで選ぶ」のフォーカスが維持される
    expect(document.activeElement).toBe(laterButton);

    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（1件）" }),
    );
    expect(screen.getByText("1件中0件を処理しました")).toBeTruthy();

    await act(async () => {
      d1.resolve({
        ok: true,
        subscription: makeSub("sub-1", "main@example.com", "仕事"),
      });
    });
  });

  test("stopRemaining で止まった行も再同期中の処理件数に反映される", async () => {
    const syncDeferred = deferred<CalendarSubscription[] | null>();
    const onCreate = vi
      .fn<(id: string) => Promise<CreateCalendarResult>>()
      .mockResolvedValueOnce({
        ok: false,
        message: "一時的なエラー",
        stopRemaining: true,
        needsSync: true,
      });
    const onSync = vi.fn(() => syncDeferred.promise);

    render(
      <DialogHarness
        calendars={SAMPLE_CALENDARS}
        onCreate={onCreate}
        onCreatedSpy={vi.fn()}
        onSync={onSync}
        onDone={vi.fn()}
      />,
    );

    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(
      screen.getByRole("button", { name: "選んだカレンダーを表示（2件）" }),
    );

    // 1件目が stopRemaining で止まり onSync が進行中でも、1/2 件処理済みとして表示・読み上げされる
    await vi.waitFor(() => {
      expect(onSync).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText("2件中1件を処理しました")).toBeTruthy();

    await act(async () => {
      syncDeferred.resolve([]);
    });
  });
});

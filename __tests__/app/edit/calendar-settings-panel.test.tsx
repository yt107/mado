import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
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
  CalendarSettingsPanel,
  type GoogleCalendarPickerOffer,
} from "@/app/edit/calendar-settings-panel";
import {
  GOOGLE_CALENDAR_SCOPES,
  type CalendarSubscription,
  type CreateCalendarSubscriptionInput,
  type GoogleCalendarStatus,
} from "@/lib/widgets/calendar";

const mocks = vi.hoisted(() => ({
  getGoogleCalendars: vi.fn(),
  linkSocial: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    "google-calendar": {
      calendars: { $get: mocks.getGoogleCalendars },
    },
  },
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    linkSocial: mocks.linkSocial,
  },
}));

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

function okJson(data: GoogleCalendarStatus) {
  return { ok: true, status: 200, json: async () => data };
}

function renderPanel(options?: {
  subscriptions?: CalendarSubscription[];
  linkError?: string | null;
  googlePicker?: GoogleCalendarPickerOffer | null;
  onAdd?: (input: CreateCalendarSubscriptionInput) => Promise<string | null>;
}) {
  const onAdd =
    options?.onAdd ??
    vi
      .fn<(input: CreateCalendarSubscriptionInput) => Promise<string | null>>()
      .mockResolvedValue(null);
  const onSettingsChange = vi.fn();
  const onUpdate = vi.fn();
  const onDelete = vi.fn();
  const onClose = vi.fn();
  const ui = (
    override?: Partial<{ googlePicker: GoogleCalendarPickerOffer | null }>,
  ) => (
    <CalendarSettingsPanel
      settings={{}}
      subscriptions={options?.subscriptions ?? []}
      sizeLabel="2×2"
      userEmail="taro@example.com"
      linkError={options?.linkError ?? null}
      googlePicker={
        override && "googlePicker" in override
          ? override.googlePicker
          : (options?.googlePicker ?? null)
      }
      onSettingsChange={onSettingsChange}
      onAdd={onAdd}
      onUpdate={onUpdate}
      onDelete={onDelete}
      onClose={onClose}
    />
  );
  const rendered = render(ui());
  return {
    onAdd,
    onUpdate,
    rerenderWithPicker: (googlePicker: GoogleCalendarPickerOffer | null) =>
      rendered.rerender(ui({ googlePicker })),
  };
}

describe("CalendarSettingsPanel の表示切替", () => {
  const sub = (visible: boolean): CalendarSubscription => ({
    id: "sub-1",
    source: "ical",
    googleCalendarId: null,
    name: "仕事",
    color: "blue",
    visible,
    lastFetchedAt: null,
    lastError: null,
  });

  test("表示中の購読は Eye が押せる状態（aria-pressed）で、押すと非表示にする", () => {
    const { onUpdate } = renderPanel({ subscriptions: [sub(true)] });

    const toggle = screen.getByRole("button", {
      name: "「仕事」を表示する",
    });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(toggle);
    expect(onUpdate).toHaveBeenCalledWith("sub-1", { visible: false });
  });

  test("非表示の購読は EyeOff・「非表示」の表示で、押すと再表示にする", () => {
    const { onUpdate } = renderPanel({ subscriptions: [sub(false)] });

    const toggle = screen.getByRole("button", {
      name: "「仕事」を表示する",
    });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("非表示")).toBeTruthy();

    fireEvent.click(toggle);
    expect(onUpdate).toHaveBeenCalledWith("sub-1", { visible: true });
  });
});

describe("CalendarSettingsPanel（Google カレンダー連携）", () => {
  test("未連携のときは「Google カレンダーとつなぐ」が出て、押すと linkSocial を呼ぶ", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({ status: "not_connected", calendars: [] }),
    );
    mocks.linkSocial.mockResolvedValue({ error: null });

    renderPanel();

    const button = await screen.findByRole("button", {
      name: "Google カレンダーとつなぐ",
    });
    fireEvent.click(button);

    expect(mocks.linkSocial).toHaveBeenCalledWith({
      provider: "google",
      scopes: [...GOOGLE_CALENDAR_SCOPES],
      callbackURL: "/edit?panel=calendar&linked=google",
      errorCallbackURL: "/edit?panel=calendar",
      additionalParams: {
        access_type: "offline",
        prompt: "consent",
        login_hint: "taro@example.com",
      },
    });
  });

  test("連携済みのときは一覧を出し、未登録を追加でき、登録済みは「登録済み」と出る", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({
        status: "connected",
        calendars: [
          { id: "taro@example.com", name: "仕事", primary: true },
          {
            id: "holiday@group.v.calendar.google.com",
            name: "日本の祝日",
            primary: false,
          },
        ],
      }),
    );

    const { onAdd } = renderPanel({
      subscriptions: [
        {
          id: "sub-1",
          source: "google",
          googleCalendarId: "taro@example.com",
          name: "仕事",
          color: "blue",
          visible: true,
          lastFetchedAt: null,
          lastError: null,
        },
      ],
    });

    expect(await screen.findByText("登録済み")).toBeTruthy();
    expect(screen.getByText("日本の祝日")).toBeTruthy();

    // Google カレンダー側の「追加」ボタン（iCal 側の追加とは別に、押せる1つ）
    const addButtons = screen.getAllByRole("button", { name: "追加" });
    fireEvent.click(addButtons[0]!);

    await vi.waitFor(() =>
      expect(onAdd).toHaveBeenCalledWith({
        source: "google",
        googleCalendarId: "holiday@group.v.calendar.google.com",
      }),
    );
  });

  test("許可不足・連携切れ・OAuth 失敗時は分かりやすく案内する", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({ status: "missing_scopes", calendars: [] }),
    );

    renderPanel({ linkError: "EMAIL_DOES_NOT_MATCH" });

    expect(
      await screen.findByText(/同じアカウントを選んでください/),
    ).toBeTruthy();
    expect(
      screen.getByText(/カレンダーの一覧と予定の両方にチェック/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Google カレンダーをつなぎ直す" }),
    ).toBeTruthy();
  });

  test("iCal 欄に Google カレンダーの URL を貼ると、Google 連携を勧める案内が出る", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({ status: "not_connected", calendars: [] }),
    );

    renderPanel();

    const input = await screen.findByLabelText("iCal の URL");
    fireEvent.change(input, {
      target: {
        value:
          "https://calendar.google.com/calendar/ical/taro%40gmail.com/private-abc/basic.ics",
      },
    });

    expect(
      screen.getByText(/上の「Google カレンダー」から連携するとより安定/),
    ).toBeTruthy();
  });

  test("連携直後に googlePicker が有効なら一覧を1回だけ取得して選択ダイアログを出す", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({
        status: "connected",
        calendars: [
          { id: "taro@example.com", name: "仕事", primary: true },
          {
            id: "holiday@group.v.calendar.google.com",
            name: "日本の祝日",
            primary: false,
          },
        ],
      }),
    );

    const onDone = vi.fn();
    renderPanel({
      googlePicker: {
        canOpen: true,
        onCreate: vi.fn(),
        onCreated: vi.fn(),
        onDone,
      },
    });

    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("表示するカレンダーを選んでください");
    expect(await screen.findByLabelText(/仕事/)).toBeTruthy();
    expect(mocks.getGoogleCalendars).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  test("連携直後に missing_scopes だったときはダイアログを閉じてパネルの警告を見せる", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({ status: "missing_scopes", calendars: [] }),
    );

    const onDone = vi.fn();
    renderPanel({
      googlePicker: {
        canOpen: true,
        onCreate: vi.fn(),
        onCreated: vi.fn(),
        onDone,
      },
    });

    expect(
      await screen.findByText(/カレンダーの一覧と予定の両方にチェック/),
    ).toBeTruthy();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("連携直後に一覧の取得が失敗したときはダイアログを閉じてエラーを出す", async () => {
    mocks.getGoogleCalendars.mockResolvedValue({ ok: false, status: 500 });

    const onDone = vi.fn();
    renderPanel({
      googlePicker: {
        canOpen: true,
        onCreate: vi.fn(),
        onCreated: vi.fn(),
        onDone,
      },
    });

    expect(
      await screen.findByText("Google カレンダーの一覧を読み込めませんでした"),
    ).toBeTruthy();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("連携直後に選べるカレンダーが 0 件のときはダイアログを閉じる", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({ status: "connected", calendars: [] }),
    );

    const onDone = vi.fn();
    renderPanel({
      googlePicker: {
        canOpen: true,
        onCreate: vi.fn(),
        onCreated: vi.fn(),
        onDone,
      },
    });

    expect(
      await screen.findByText("選べるカレンダーが見つかりませんでした"),
    ).toBeTruthy();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("canOpen が false のあいだは開かず、true に変わると再取得せずに一覧つきで開く", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({
        status: "connected",
        calendars: [{ id: "taro@example.com", name: "仕事", primary: true }],
      }),
    );

    const onDone = vi.fn();
    const baseOffer: GoogleCalendarPickerOffer = {
      canOpen: false,
      onCreate: vi.fn(),
      onCreated: vi.fn(),
      onDone,
    };
    const { rerenderWithPicker } = renderPanel({ googlePicker: baseOffer });

    // パネル側に一覧が表示された時点ではまだダイアログを開かず、onDone も呼ばない
    expect(await screen.findByText("仕事")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onDone).not.toHaveBeenCalled();

    rerenderWithPicker({ ...baseOffer, canOpen: true });

    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("仕事");
    expect(mocks.getGoogleCalendars).toHaveBeenCalledTimes(1);
  });

  test("StrictMode で二重マウントされても Google カレンダー一覧の GET は1回だけ送る", async () => {
    mocks.getGoogleCalendars.mockResolvedValue(
      okJson({
        status: "connected",
        calendars: [{ id: "taro@example.com", name: "仕事", primary: true }],
      }),
    );

    render(
      <StrictMode>
        <CalendarSettingsPanel
          settings={{}}
          subscriptions={[]}
          sizeLabel="2×2"
          userEmail="taro@example.com"
          googlePicker={{
            canOpen: true,
            onCreate: vi.fn(),
            onCreated: vi.fn(),
            onDone: vi.fn(),
          }}
          onSettingsChange={vi.fn()}
          onAdd={vi.fn().mockResolvedValue(null)}
          onUpdate={vi.fn()}
          onDelete={vi.fn()}
          onClose={vi.fn()}
        />
      </StrictMode>,
    );

    expect(await screen.findByLabelText(/仕事/)).toBeTruthy();
    expect(mocks.getGoogleCalendars).toHaveBeenCalledTimes(1);
  });
});

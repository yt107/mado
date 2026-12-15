import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { CalendarSettingsPanel } from "@/app/edit/calendar-settings-panel";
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
  onAdd?: (input: CreateCalendarSubscriptionInput) => Promise<string | null>;
}) {
  const onAdd =
    options?.onAdd ??
    vi
      .fn<(input: CreateCalendarSubscriptionInput) => Promise<string | null>>()
      .mockResolvedValue(null);
  render(
    <CalendarSettingsPanel
      settings={{}}
      subscriptions={options?.subscriptions ?? []}
      sizeLabel="2×2"
      userEmail="taro@example.com"
      linkError={options?.linkError ?? null}
      onSettingsChange={vi.fn()}
      onAdd={onAdd}
      onUpdate={vi.fn()}
      onDelete={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  return { onAdd };
}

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
      callbackURL: "/edit?panel=calendar",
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
});

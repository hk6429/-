import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { HomeScreen } from "@/components/home-screen";
import { createEmptyCase, type LocalCase } from "@/lib/domain/case";

function item(
  localId: string,
  status: LocalCase["status"] = "draft",
): LocalCase {
  return {
    ...createEmptyCase(localId, "2026-07-01T00:00:00.000Z"),
    category: "learning",
    status,
    selectedDraft: status === "ready" ? "準備傳給家長的草稿" : "",
  };
}

function renderHome(
  cases: LocalCase[],
  overrides: Partial<React.ComponentProps<typeof HomeScreen>> = {},
) {
  const props: React.ComponentProps<typeof HomeScreen> = {
    cases,
    today: "2026-07-29",
    loading: false,
    error: null,
    syncStatus: "本機模式",
    syncPreference: "local-only",
    permanentFailures: 0,
    onSyncPreferenceChange: vi.fn(),
    onCreate: vi.fn(),
    onOpen: vi.fn(),
    onRestart: vi.fn(),
    onExportBackup: vi.fn(async () => undefined),
    onImportBackup: vi.fn(async () => undefined),
    hasCloudWorkspace: false,
    onDeleteCase: vi.fn(async () => undefined),
    onClearLocal: vi.fn(async () => undefined),
    onClearCloudAndLocal: vi.fn(async () => undefined),
    ...overrides,
  };
  render(<HomeScreen {...props} />);
  return props;
}

describe("home information design", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("uses a stable privacy-safe case name and keeps destructive actions under More", async () => {
    const user = userEvent.setup();
    const draft = item("case-abc123");
    const props = renderHome([draft]);

    expect(
      screen.getByRole("heading", {
        name: "學習事件｜7月1日｜代碼 C123",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /繼續填寫/ }),
    ).toBeVisible();
    const more = screen.getByText("更多").closest("details");
    expect(more).not.toHaveAttribute("open");
    expect(
      within(more as HTMLElement).getByRole("button", { name: /永久刪除/ }),
    ).toBeInTheDocument();

    await user.click(screen.getByText("更多"));
    expect(more).toHaveAttribute("open");
    await user.click(screen.getByRole("button", { name: /從頭檢視/ }));
    expect(props.onRestart).toHaveBeenCalledWith(draft);
    expect(
      screen.getByRole("button", { name: /永久刪除/ }),
    ).toBeVisible();
  });

  it("keeps the hero and action together, then places case groups in a dedicated overview grid", () => {
    renderHome([]);
    const hero = document.querySelector(".home-hero");
    const overview = document.querySelector(".case-overview-grid");

    expect(hero).toContainElement(
      screen.getByRole("heading", { name: "親師導航員" }),
    );
    expect(hero).toContainElement(
      screen.getByRole("button", { name: "建立新的溝通事件" }),
    );
    expect(overview).toContainElement(
      screen.getByRole("heading", { name: "逾期／今天（0）" }),
    );
    expect(overview).toContainElement(
      screen.getByText("已完成（0）"),
    );
  });

  it("confirms deletion in a modal using the same stable case name", async () => {
    const user = userEvent.setup();
    const draft = item("case-abc123");
    const props = renderHome([draft]);

    await user.click(screen.getByText("更多"));
    await user.click(screen.getByRole("button", { name: /永久刪除/ }));
    const dialog = screen.getByRole("dialog", {
      name: "永久刪除這筆事件？",
    });
    expect(dialog).toHaveTextContent("學習事件｜7月1日｜代碼 C123");

    await user.click(
      within(dialog).getByRole("button", { name: "永久刪除這筆事件" }),
    );
    expect(props.onDeleteCase).toHaveBeenCalledWith(draft);
  });

  it("explains the first sync choice in teacher language and defers technical fields", async () => {
    const user = userEvent.setup();
    const props = renderHome([], { syncPreference: "undecided" });

    expect(
      screen.getByRole("heading", { name: "資料要怎麼保存？" }),
    ).toBeVisible();
    expect(screen.getByText("只存這台裝置")).toBeVisible();
    expect(screen.getByText("匿名同步追蹤狀態")).toBeVisible();
    const details = screen
      .getByText("查看傳送資料細節")
      .closest("details");
    expect(details).not.toHaveAttribute("open");

    await user.click(screen.getByText("查看傳送資料細節"));
    expect(details).toHaveAttribute("open");
    expect(within(details as HTMLElement).getByText(/eventId/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "只存這台裝置（建議先用）" }),
    );
    expect(props.onSyncPreferenceChange).toHaveBeenCalledWith("local-only");
  });

  it("keeps selected sync settings, help and data management in a collapsed secondary area", async () => {
    const user = userEvent.setup();
    const props = renderHome([]);

    expect(screen.getByRole("status")).toHaveTextContent(
      "資料模式：只存這台裝置",
    );
    const secondary = screen
      .getByText("資料、隱私與說明")
      .closest("details");
    expect(secondary).not.toHaveAttribute("open");

    await user.click(screen.getByText("資料、隱私與說明"));
    expect(secondary).toHaveAttribute("open");
    expect(screen.getByRole("heading", { name: "使用說明與隱私" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "啟用匿名同步" }));
    expect(props.onSyncPreferenceChange).toHaveBeenCalledWith("enabled");
  });
});

function ConfirmDialogHarness({ onConfirm }: { onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        開啟確認
      </button>
      <ConfirmDialog
        open={open}
        title="確認危險操作"
        confirmLabel="確認"
        onConfirm={onConfirm}
        onCancel={() => setOpen(false)}
      >
        <p>這項操作無法復原。</p>
      </ConfirmDialog>
    </>
  );
}

describe("ConfirmDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens modally, handles Escape and returns focus to the opener", async () => {
    const user = userEvent.setup();
    const showModal = vi.fn(function show(this: HTMLDialogElement) {
        this.setAttribute("open", "");
      });
    const close = vi.fn(function close(this: HTMLDialogElement) {
        this.removeAttribute("open");
      });
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: showModal,
    });
    Object.defineProperty(HTMLDialogElement.prototype, "close", {
      configurable: true,
      value: close,
    });

    render(<ConfirmDialogHarness onConfirm={vi.fn()} />);
    const opener = screen.getByRole("button", { name: "開啟確認" });
    await user.click(opener);

    const dialog = screen.getByRole("dialog", { name: "確認危險操作" });
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveAttribute("open");
    const actions = within(dialog).getAllByRole("button");
    expect(actions[0]).toHaveTextContent("取消");
    expect(actions[0]).toHaveClass("button-secondary");
    expect(actions[1]).toHaveTextContent("確認");
    expect(actions[1]).toHaveClass("button-primary");

    fireEvent(dialog, new Event("cancel", { bubbles: false, cancelable: true }));
    expect(dialog).not.toHaveAttribute("open");
    expect(opener).toHaveFocus();

    delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal;
    delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).close;
  });
});

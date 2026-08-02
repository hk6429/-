import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HomeScreen } from "@/components/home-screen";
import { createEmptyCase, type LocalCase } from "@/lib/domain/case";

function item(
  localId: string,
  status: LocalCase["status"],
  followUpAt: string | null,
): LocalCase {
  return {
    ...createEmptyCase(localId, "2026-07-01T00:00:00.000Z"),
    status,
    followUpAt,
    selectedDraft: status === "ready" ? "準備傳給家長的草稿" : "",
  };
}

function renderHome(cases: LocalCase[]) {
  const onOpen = vi.fn();
  const onRestart = vi.fn();
  render(
    <HomeScreen
      cases={cases}
      today="2026-07-29"
      loading={false}
      error={null}
      syncStatus="本機模式"
      syncPreference="local-only"
      permanentFailures={0}
      onSyncPreferenceChange={() => undefined}
      onCreate={() => undefined}
      onOpen={onOpen}
      onRestart={onRestart}
      onExportBackup={async () => undefined}
      onImportBackup={async () => undefined}
      hasCloudWorkspace={false}
      onDeleteCase={async () => undefined}
      onClearLocal={async () => undefined}
      onClearCloudAndLocal={async () => undefined}
    />,
  );
  return { onOpen, onRestart };
}

describe("home case groups", () => {
  afterEach(cleanup);

  it("shows urgent, upcoming, draft and collapsed completed counts", () => {
    renderHome([
      item("overdue", "contact_again", "2026-07-28"),
      item("today", "referred", "2026-07-29"),
      item("future", "observing", "2026-08-02"),
      item("draft", "draft", null),
      item("ready", "ready", null),
      item("done", "completed", "2026-07-20"),
    ]);

    expect(
      screen.getByRole("heading", { name: "逾期／今天（2）" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "近期追蹤（1）" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "尚未完成的草稿（2）" }),
    ).toBeVisible();
    const completed = screen.getByText("已完成（1）").closest("details");
    expect(completed).not.toHaveAttribute("open");
  });

  it("offers exact resume and start-over actions for an unfinished case", async () => {
    const user = userEvent.setup();
    const draft = item("draft", "draft", null);
    draft.flowStep = "preview";
    const { onOpen, onRestart } = renderHome([draft]);
    const section = screen
      .getByRole("heading", { name: "尚未完成的草稿（1）" })
      .closest("section");
    expect(section).not.toBeNull();

    await user.click(
      within(section as HTMLElement).getByRole("button", {
        name: /繼續填寫/,
      }),
    );
    expect(onOpen).toHaveBeenCalledWith(draft);
    await user.click(
      within(section as HTMLElement).getByRole("button", {
        name: /從頭檢視/,
      }),
    );
    expect(onRestart).toHaveBeenCalledWith(draft);
  });
});

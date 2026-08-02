import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CaseFlow } from "@/components/case-flow";
import { createEmptyCase, type LocalCase } from "@/lib/domain/case";

describe("saved five-step flow", () => {
  afterEach(cleanup);

  it("shows the step name and resumes an encrypted case at its exact step", () => {
    const item = createEmptyCase(
      "resume-preview",
      "2026-07-29T00:00:00.000Z",
    );
    item.observableFacts = "本週兩次沒有帶聯絡簿";
    item.flowStep = "preview";

    render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={item}
        onAutosave={async () => undefined}
        onComplete={() => undefined}
        onExit={() => undefined}
      />,
    );

    expect(
      screen.getByText("步驟 3／5｜匿名預覽｜約 1 分鐘"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "儲存草稿並回首頁" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "回到方式與目標" }),
    ).toBeVisible();
  });

  it("persists the next step and exits without creating a duplicate case", async () => {
    const user = userEvent.setup();
    const onAutosave = vi.fn(async (item: LocalCase) => {
      void item;
    });
    const onExit = vi.fn();
    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={onAutosave}
        onComplete={() => undefined}
        onExit={onExit}
      />,
    );

    await user.type(
      screen.getByLabelText("可觀察事實"),
      "本週兩次沒有帶聯絡簿",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await waitFor(() =>
      expect(onAutosave.mock.calls.at(-1)?.[0].flowStep).toBe("goal"),
    );
    await user.click(
      screen.getByRole("button", { name: "儲存草稿並回首頁" }),
    );

    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(
      new Set(onAutosave.mock.calls.map(([saved]) => saved.localId)).size,
    ).toBe(1);
  });

  it("saves a selected draft as ready without inventing parent contact", async () => {
    const user = userEvent.setup();
    const onAutosave = vi.fn(async (item: LocalCase) => {
      void item;
    });
    const onExit = vi.fn();
    const item = createEmptyCase(
      "ready-later",
      "2026-07-29T00:00:00.000Z",
    );
    item.flowStep = "drafts";
    item.draftVariants = {
      gentle: "溫和草稿",
      direct: "直接草稿",
      collaborative: "協作草稿",
      safetyNotes: [],
    };
    item.selectedDraft = "溫和草稿";

    render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={item}
        onAutosave={onAutosave}
        onComplete={() => undefined}
        onExit={onExit}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "暫存，稍後聯絡" }),
    );

    await waitFor(() =>
      expect(onAutosave.mock.calls.at(-1)?.[0]).toMatchObject({
        localId: "ready-later",
        status: "ready",
        flowStep: "drafts",
        parentResponse: "",
        agreement: "",
      }),
    );
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});

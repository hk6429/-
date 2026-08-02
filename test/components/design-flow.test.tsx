import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { CaseFlow } from "@/components/case-flow";
import { createEmptyCase } from "@/lib/domain/case";

function itemAt(step: "preview" | "drafts") {
  const item = createEmptyCase(
    `design-${step}`,
    "2026-07-29T00:00:00.000Z",
  );
  item.flowStep = step;
  item.observableFacts = "本週兩次未在約定時間繳交閱讀紀錄";
  item.channel = "line";
  item.communicationGoal = "collaborate";
  item.category = "learning";
  item.desiredAction = "本週五前一起確認兩次閱讀紀錄";
  item.draftVariants = {
    gentle: "溫和草稿",
    direct: "直接草稿",
    collaborative: "協作草稿",
    safetyNotes: [],
  };
  item.selectedDraft = "溫和草稿";
  return item;
}

describe("implemented design review flow", () => {
  afterEach(cleanup);

  it("gives the draft step a measurable progress indicator and one primary result action", () => {
    render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={itemAt("drafts")}
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );

    expect(
      screen.getByRole("progressbar", {
        name: "五步驟流程：目前第 4 步",
      }),
    ).toHaveAttribute("aria-valuenow", "4");
    expect(
      screen.getByRole("button", { name: "已聯絡，記錄結果" }),
    ).toHaveClass("button-primary");
    expect(
      screen.getByRole("button", { name: "回到匿名預覽" }),
    ).toHaveClass("button-tertiary");
  });

  it("edits each anonymous preview section without ambiguous back navigation", async () => {
    const user = userEvent.setup();
    render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={itemAt("preview")}
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "編輯合作行動" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("希望形成的合作行動")).toHaveFocus(),
    );
    expect(
      screen.getByRole("button", { name: "回到匿名預覽" }),
    ).toBeVisible();
  });
});

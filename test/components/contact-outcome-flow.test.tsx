import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CaseFlow } from "@/components/case-flow";
import { createEmptyCase } from "@/lib/domain/case";

function followUpCase() {
  const item = createEmptyCase(
    "contact-outcome",
    "2026-07-29T00:00:00.000Z",
  );
  item.flowStep = "follow-up";
  item.observableFacts = "本週兩次沒有帶聯絡簿";
  item.category = "learning";
  item.selectedDraft = "想和家長確認近期狀況。";
  item.draftVariants = {
    gentle: item.selectedDraft,
    direct: item.selectedDraft,
    collaborative: item.selectedDraft,
    safetyNotes: [],
  };
  return item;
}

describe("truthful contact outcomes", () => {
  afterEach(cleanup);

  it("saves no response without fake parent text or agreement", async () => {
    const user = userEvent.setup();
    const onAutosave = vi.fn(async () => undefined);
    const onComplete = vi.fn();
    render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={followUpCase()}
        onAutosave={onAutosave}
        onComplete={onComplete}
      />,
    );

    await user.selectOptions(screen.getByLabelText("聯絡結果"), "no_response");
    await user.type(screen.getByLabelText("老師下一步"), "明天下午再次致電");
    fireEvent.change(screen.getByLabelText("追蹤日期"), {
      target: { value: "2026-07-30" },
    });
    await user.click(
      screen.getByRole("button", { name: "完成本次紀錄" }),
    );

    await waitFor(() =>
      expect(onComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          contactOutcome: "no_response",
          status: "contact_again",
          parentResponse: "",
          agreement: "",
          nextAction: "明天下午再次致電",
        }),
      ),
    );
  });

  it("requires a real agreement only for consensus", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={followUpCase()}
        onAutosave={async () => undefined}
        onComplete={onComplete}
      />,
    );

    await user.selectOptions(screen.getByLabelText("聯絡結果"), "consensus");
    await user.type(screen.getByLabelText("家長回應"), "家長願意協助");
    await user.type(screen.getByLabelText("老師下一步"), "週五確認");
    fireEvent.change(screen.getByLabelText("追蹤日期"), {
      target: { value: "2026-08-01" },
    });
    expect(
      screen.getByRole("button", { name: "完成本次紀錄" }),
    ).toBeDisabled();
    await user.type(screen.getByLabelText("雙方約定"), "週四前補交");
    expect(
      screen.getByRole("button", { name: "完成本次紀錄" }),
    ).toBeEnabled();
  });

  it("saves a direct anonymous referral without fabricated contact", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={followUpCase()}
        onAutosave={async () => undefined}
        onComplete={onComplete}
      />,
    );

    await user.selectOptions(screen.getByLabelText("聯絡結果"), "referred");
    await user.selectOptions(
      screen.getByLabelText("匿名轉介類型"),
      "counseling",
    );
    await user.type(screen.getByLabelText("老師下一步"), "確認輔導室已承接");
    fireEvent.change(screen.getByLabelText("追蹤日期"), {
      target: { value: "2026-07-30" },
    });
    await user.click(
      screen.getByRole("button", { name: "完成本次紀錄" }),
    );

    await waitFor(() =>
      expect(onComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          contactOutcome: "referred",
          referralType: "counseling",
          status: "referred",
          parentResponse: "",
          agreement: "",
        }),
      ),
    );
  });
});

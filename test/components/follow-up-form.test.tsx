import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { FollowUpForm } from "@/components/follow-up-form";
import type {
  ContactOutcome,
  ReferralType,
} from "@/lib/domain/case";

function StatusHarness() {
  const [outcome, setOutcome] = useState<ContactOutcome | null>(null);
  const [referralType, setReferralType] = useState<ReferralType | null>(null);
  return (
    <FollowUpForm
      contactOutcome={outcome}
      referralType={referralType}
      parentResponse=""
      agreement=""
      nextAction=""
      followUpAt=""
      onContactOutcome={setOutcome}
      onReferralType={setReferralType}
      onParentResponse={() => undefined}
      onAgreement={() => undefined}
      onNextAction={() => undefined}
      onFollowUpAt={() => undefined}
    />
  );
}

describe("conditional follow-up form", () => {
  afterEach(cleanup);

  it("asks for the contact result before showing situation fields", async () => {
    const user = userEvent.setup();
    render(<StatusHarness />);

    expect(screen.getByLabelText("聯絡結果")).toHaveValue("");
    expect(screen.queryByLabelText("雙方約定")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("聯絡結果"), "no_response");

    expect(screen.getByLabelText("老師下一步")).toBeVisible();
    expect(screen.queryByLabelText("雙方約定")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("匿名轉介類型")).not.toBeInTheDocument();
  });

  it("moves through contact results with keyboard arrows", async () => {
    const user = userEvent.setup();
    render(<StatusHarness />);
    const outcome = screen.getByLabelText("聯絡結果");
    outcome.focus();

    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");

    expect(outcome).toHaveValue("consensus");
  });

  it("requires agreement fields only for consensus", async () => {
    const user = userEvent.setup();
    render(<StatusHarness />);

    await user.selectOptions(screen.getByLabelText("聯絡結果"), "disagreed");
    expect(screen.getByLabelText("目前情況（選填）")).toBeVisible();
    expect(screen.queryByLabelText("雙方約定")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("聯絡結果"), "consensus");
    expect(screen.getByLabelText("家長回應")).toBeVisible();
    expect(screen.getByLabelText("雙方約定")).toBeVisible();
  });

  it("collects only an anonymous referral type and follow-up details when referred", async () => {
    const user = userEvent.setup();
    render(<StatusHarness />);

    await user.selectOptions(screen.getByLabelText("聯絡結果"), "referred");

    expect(screen.getByLabelText("匿名轉介類型")).toBeVisible();
    expect(screen.getByText(/轉介不等於完成/)).toBeVisible();
    expect(screen.queryByLabelText("家長回應")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("雙方約定")).not.toBeInTheDocument();
  });
});

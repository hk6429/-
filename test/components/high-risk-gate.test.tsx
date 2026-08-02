import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { CaseFlow } from "@/components/case-flow";

function renderFlow() {
  render(
    <CaseFlow
      password="teacher-passphrase"
      onAutosave={async () => undefined}
      onComplete={() => undefined}
    />,
  );
}

describe("high-risk boundary", () => {
  afterEach(cleanup);

  it("stops the general draft flow for self-harm language until formal support has started", async () => {
    const user = userEvent.setup();
    renderFlow();

    expect(
      screen.getByText(/自傷、家暴或霸凌威脅.*不應只用一般親師草稿處理/),
    ).toBeVisible();
    await user.type(
      screen.getByLabelText("可觀察事實"),
      "學生表示可能會自傷",
    );

    expect(
      screen.getByRole("heading", { name: "先停止一般親師草稿流程" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "下一步" })).toBeDisabled();
    expect(
      screen.getByText(/這不是法律判斷或心理診斷/),
    ).toBeVisible();

    await user.click(
      screen.getByLabelText(/已啟動校內正式支持流程/),
    );
    expect(screen.getByRole("button", { name: "下一步" })).toBeEnabled();
    expect(
      screen.getByText(/後續內容只作為輔助紀錄/),
    ).toBeVisible();
  });

  it.each([
    "學生說在家遭遇家暴",
    "學生收到同學持續霸凌與威脅訊息",
  ])("also blocks another high-risk example: %s", async (facts) => {
    const user = userEvent.setup();
    renderFlow();

    await user.type(screen.getByLabelText("可觀察事實"), facts);

    expect(
      screen.getByRole("heading", { name: "先停止一般親師草稿流程" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "下一步" })).toBeDisabled();
  });

  it("does not misclassify an ordinary reading record and still allows a manual risk declaration", async () => {
    const user = userEvent.setup();
    renderFlow();

    await user.type(
      screen.getByLabelText("可觀察事實"),
      "學生今天第一節課未交閱讀紀錄",
    );
    expect(
      screen.queryByRole("heading", { name: "先停止一般親師草稿流程" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下一步" })).toBeEnabled();

    await user.click(
      screen.getByLabelText(/可能涉及立即安全風險/),
    );
    expect(
      screen.getByRole("heading", { name: "先停止一般親師草稿流程" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "下一步" })).toBeDisabled();
  });
});

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DeviceLock } from "@/components/device-lock";

describe("first-run device passphrase guidance", () => {
  afterEach(cleanup);

  it("keeps recovery and all setup rules visible while explaining each invalid value", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);

    render(<DeviceLock mode="setup" error={null} onSubmit={onSubmit} />);

    expect(
      screen.getByText(/忘記裝置密語後，既有案件將無法解開或復原/),
    ).toBeVisible();
    expect(screen.getByText(/至少 12 個非空白字元/)).toBeVisible();
    expect(screen.getByText(/不能全部是空白/)).toBeVisible();
    expect(screen.getByText(/避開全數字、連號與常見弱密語/)).toBeVisible();
    expect(screen.getByText(/不要只重複同一個字元/)).toBeVisible();

    const password = screen.getByLabelText("裝置密語");
    const confirmation = screen.getByLabelText("確認裝置密語");
    const revealPassword = screen.getByRole("button", {
      name: "顯示裝置密語",
    });
    expect(password).toHaveAttribute("type", "password");
    await user.click(revealPassword);
    expect(password).toHaveAttribute("type", "text");
    expect(
      screen.getByRole("button", { name: "隱藏裝置密語" }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.type(password, "短密語九個字元");
    expect(screen.getByText(/目前只有 7 個非空白字元/)).toBeVisible();

    await user.clear(password);
    await user.type(password, "   ");
    expect(screen.getByText("不能只輸入空白。")).toBeVisible();

    await user.clear(password);
    await user.type(password, "123456789012");
    expect(screen.getByText("不能全部使用數字。")).toBeVisible();

    await user.clear(password);
    await user.type(password, "aaaaaaaaaaaa");
    expect(screen.getByText("不能只重複同一個字元。")).toBeVisible();

    await user.clear(password);
    await user.type(password, "safe-abcd-words");
    expect(
      screen.getByText(
        "不能包含連續遞增或遞減的字母或數字（例如 abcd、4321）。",
      ),
    ).toBeVisible();

    await user.clear(password);
    await user.type(password, "safe-4321-words");
    expect(
      screen.getByText(
        "不能包含連續遞增或遞減的字母或數字（例如 abcd、4321）。",
      ),
    ).toBeVisible();

    await user.clear(password);
    await user.type(password, "safe-password-phrase");
    expect(screen.getByText("不能包含常見弱密語片段。")).toBeVisible();

    await user.clear(password);
    await user.type(password, "teacher-passphrase");
    await user.type(confirmation, "different-teacher-key");
    expect(screen.getByText("兩次輸入的裝置密語不一致")).toBeVisible();
    expect(confirmation).toHaveAttribute("aria-invalid", "true");
    expect(confirmation).toHaveAccessibleDescription(
      "兩次輸入的裝置密語不一致",
    );
    expect(
      screen.getByRole("button", { name: "設定裝置密語" }),
    ).toBeDisabled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("continues accepting an existing shorter verifier during unlock", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);

    render(<DeviceLock mode="unlock" error={null} onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText("裝置密語"), "old-key{Enter}");

    expect(onSubmit).toHaveBeenCalledWith("old-key");
    expect(screen.queryByText(/至少 12 個非空白字元/)).not.toBeInTheDocument();
  });
});

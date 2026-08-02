import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BackupImportForm } from "@/components/backup-manager";
import { createEmptyCase } from "@/lib/domain/case";
import { exportEncryptedCaseBackup } from "@/lib/storage/backup";

describe("encrypted backup recovery UI", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps first-run recovery collapsed until the user expands it", async () => {
    const user = userEvent.setup();

    render(
      <BackupImportForm setup existingIds={[]} onConfirm={vi.fn()} />,
    );

    const recovery = screen.getByText("已有備份？從加密備份復原");
    expect(recovery).toBeVisible();
    expect(screen.queryByLabelText("備份檔")).not.toBeVisible();

    await user.click(recovery);

    expect(screen.getByLabelText("備份檔")).toBeVisible();
    expect(screen.getByLabelText("備份檔密碼")).toBeVisible();
  });

  it("reveals backup passphrases and associates field errors", async () => {
    const user = userEvent.setup();

    render(
      <BackupImportForm setup existingIds={[]} onConfirm={vi.fn()} />,
    );
    await user.click(screen.getByText("已有備份？從加密備份復原"));

    const backupPassword = screen.getByLabelText("備份檔密碼");
    expect(backupPassword).toHaveAttribute("type", "password");
    await user.click(
      screen.getByRole("button", { name: "顯示備份檔密碼" }),
    );
    expect(backupPassword).toHaveAttribute("type", "text");
    expect(
      screen.getByRole("button", { name: "隱藏備份檔密碼" }),
    ).toHaveAttribute("aria-pressed", "true");

    const devicePassword = screen.getByLabelText("新裝置密語");
    await user.type(devicePassword, "太短");
    expect(devicePassword).toHaveAttribute("aria-invalid", "true");
    expect(devicePassword).toHaveAccessibleDescription(/非空白字元/);

    await user.clear(devicePassword);
    await user.type(devicePassword, "清晨橘子 河流月光 夜車玻璃");
    const confirmation = screen.getByLabelText("確認新裝置密語");
    await user.type(confirmation, "另一組完全不同的安全密語");
    expect(confirmation).toHaveAttribute("aria-invalid", "true");
    expect(confirmation).toHaveAccessibleDescription(
      "兩次輸入的新裝置密語不一致",
    );
  });

  it("previews counts and requires a second confirmation before recovery", async () => {
    const user = userEvent.setup();
    const item = createEmptyCase("case-one", new Date(0).toISOString());
    item.observableFacts = "不應顯示在預覽的敏感內容";
    const source = await exportEncryptedCaseBackup(
      [item],
      "backup-password",
    );
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <BackupImportForm
        setup
        existingIds={async () => ["case-one", "residual-case"]}
        onConfirm={onConfirm}
      />,
    );
    await user.click(screen.getByText("已有備份？從加密備份復原"));
    await user.upload(
      screen.getByLabelText("備份檔"),
      new File([source], "backup.json", { type: "application/json" }),
    );
    await user.type(screen.getByLabelText("備份檔密碼"), "backup-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.click(screen.getByRole("button", { name: "檢查備份" }));

    expect(await screen.findByText(/備份共 1 筆.*衝突 1 筆/)).toBeVisible();
    expect(document.body).not.toHaveTextContent("不應顯示在預覽");
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "確認匯入並建立裝置密語" }),
    );
    expect(onConfirm).toHaveBeenCalledWith(
      [expect.objectContaining({ localId: "case-one" })],
      "清晨橘子 河流月光 夜車玻璃",
    );
  });

  it("fails closed for a wrong backup password", async () => {
    const user = userEvent.setup();
    const source = await exportEncryptedCaseBackup([], "backup-password");
    const onConfirm = vi.fn();
    render(
      <BackupImportForm setup existingIds={[]} onConfirm={onConfirm} />,
    );
    await user.click(screen.getByText("已有備份？從加密備份復原"));
    await user.upload(
      screen.getByLabelText("備份檔"),
      new File([source], "backup.json", { type: "application/json" }),
    );
    await user.type(screen.getByLabelText("備份檔密碼"), "wrong-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.click(screen.getByRole("button", { name: "檢查備份" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("無法讀取備份");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does not publish a preview after pagehide interrupts decryption", async () => {
    const user = userEvent.setup();
    const source = await exportEncryptedCaseBackup([], "backup-password");
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    const decrypt = vi
      .spyOn(crypto.subtle, "decrypt")
      .mockImplementation(async (...args) => {
        await blocked;
        return originalDecrypt(...args);
      });
    render(
      <BackupImportForm setup existingIds={[]} onConfirm={vi.fn()} />,
    );
    await user.click(screen.getByText("已有備份？從加密備份復原"));
    await user.upload(
      screen.getByLabelText("備份檔"),
      new File([source], "backup.json", { type: "application/json" }),
    );
    await user.type(screen.getByLabelText("備份檔密碼"), "backup-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.click(screen.getByRole("button", { name: "檢查備份" }));
    await vi.waitFor(() => expect(decrypt).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    release();
    await blocked;
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.queryByText(/備份共/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("clears every recovery password when the page is hidden", async () => {
    const user = userEvent.setup();
    render(
      <BackupImportForm setup existingIds={[]} onConfirm={vi.fn()} />,
    );
    await user.click(screen.getByText("已有備份？從加密備份復原"));
    await user.click(
      screen.getByRole("button", { name: "顯示備份檔密碼" }),
    );
    await user.type(screen.getByLabelText("備份檔密碼"), "backup-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );

    window.dispatchEvent(new PageTransitionEvent("pagehide"));

    await vi.waitFor(() => {
      expect(screen.getByLabelText("備份檔密碼")).toHaveValue("");
      expect(screen.getByLabelText("備份檔密碼")).toHaveAttribute(
        "type",
        "password",
      );
      expect(screen.getByLabelText("新裝置密語")).toHaveValue("");
      expect(screen.getByLabelText("確認新裝置密語")).toHaveValue("");
    });
  });

  it("clears an interrupted inspection so a visible retry works without reload", async () => {
    const user = userEvent.setup();
    const item = createEmptyCase("retry-inspect", new Date(0).toISOString());
    const source = await exportEncryptedCaseBackup(
      [item],
      "backup-password",
    );
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    let decryptCalls = 0;
    vi.spyOn(crypto.subtle, "decrypt").mockImplementation(async (...args) => {
      decryptCalls += 1;
      if (decryptCalls === 1) await blocked;
      return originalDecrypt(...args);
    });
    render(
      <BackupImportForm setup existingIds={[]} onConfirm={vi.fn()} />,
    );
    await user.click(screen.getByText("已有備份？從加密備份復原"));
    await user.upload(
      screen.getByLabelText("備份檔"),
      new File([source], "backup.json", { type: "application/json" }),
    );
    await user.type(screen.getByLabelText("備份檔密碼"), "backup-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    const inspect = screen.getByRole("button", { name: "檢查備份" });
    await user.click(inspect);
    await vi.waitFor(() => expect(decryptCalls).toBe(1));

    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    release();
    await blocked;
    await vi.waitFor(() => expect(inspect).toBeEnabled());
    expect(screen.queryByText(/備份共/)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("備份檔密碼"), "backup-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.click(inspect);
    expect(await screen.findByText(/備份共 1 筆/)).toBeVisible();
  });

  it("clears an interrupted confirmation so inspection and confirmation can retry", async () => {
    const user = userEvent.setup();
    const item = createEmptyCase("retry-confirm", new Date(0).toISOString());
    const source = await exportEncryptedCaseBackup(
      [item],
      "backup-password",
    );
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onConfirm = vi
      .fn()
      .mockImplementationOnce(async () => {
        await blocked;
      })
      .mockResolvedValueOnce(undefined);
    render(
      <BackupImportForm setup existingIds={[]} onConfirm={onConfirm} />,
    );
    await user.click(screen.getByText("已有備份？從加密備份復原"));
    await user.upload(
      screen.getByLabelText("備份檔"),
      new File([source], "backup.json", { type: "application/json" }),
    );
    await user.type(screen.getByLabelText("備份檔密碼"), "backup-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    const inspect = screen.getByRole("button", { name: "檢查備份" });
    await user.click(inspect);
    const confirm = await screen.findByRole("button", {
      name: "確認匯入並建立裝置密語",
    });
    await user.click(confirm);
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    release();
    await blocked;
    await vi.waitFor(() => expect(inspect).toBeEnabled());
    expect(screen.queryByText(/備份共/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("備份檔密碼"), "backup-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "清晨橘子 河流月光 夜車玻璃",
    );
    await user.click(inspect);
    await user.click(
      await screen.findByRole("button", {
        name: "確認匯入並建立裝置密語",
      }),
    );
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
  });
});

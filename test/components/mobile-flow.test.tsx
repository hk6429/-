import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "@/components/app-shell";
import { CaseFlow } from "@/components/case-flow";
import { createEmptyCase } from "@/lib/domain/case";
import {
  DEVICE_PASSWORD_STORAGE_KEY,
  saveDevicePasswordVerifier,
} from "@/lib/security/device-password";
import { decryptJson, encryptJson } from "@/lib/security/crypto";
import { exportEncryptedCaseBackup } from "@/lib/storage/backup";
import { SyncQueue } from "@/lib/storage/sync-queue";
import { SYNC_PREFERENCE_STORAGE_KEY } from "@/lib/storage/sync-preference";
import { LocalVault } from "@/lib/storage/vault";
import {
  WORKSPACE_STORAGE_KEY,
  type WorkspaceClient,
} from "@/lib/storage/workspace-client";
import { installTestLocalStorage } from "../support/local-storage";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function openDataManagement(
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  await user.click(await screen.findByText("資料、隱私與說明"));
  await user.click(
    await screen.findByRole("button", { name: "開啟資料管理" }),
  );
}

describe("phone-first app shell", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  beforeEach(() => {
    installTestLocalStorage().clear();
  });

  it("requires matching passwords before the first local setup completes", async () => {
    const user = userEvent.setup();

    render(<AppShell />);

    expect(
      await screen.findByRole("heading", { name: "設定裝置密語" }),
    ).toBeVisible();
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "different-teacher-key",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));

    expect(screen.getByText("兩次輸入的裝置密語不一致")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "建立新的溝通事件" }),
    ).not.toBeInTheDocument();
  });

  it("sets the password and reaches the one primary local action", async () => {
    const user = userEvent.setup();

    render(<AppShell />);

    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), " teacher-passphrase ");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));

    expect(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    ).toBeVisible();
    expect(screen.queryByText("桌機專用功能")).not.toBeInTheDocument();
  });

  it("re-verifies the current password and revokes the backup download URL", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => "blob:encrypted-backup");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    });
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      function recordDownload(this: HTMLAnchorElement) {
        downloads.push(this.download);
      },
    );

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await user.click(
      await screen.findByRole("button", { name: "只存這台裝置（建議先用）" }),
    );
    await openDataManagement(user);
    await user.type(
      screen.getByLabelText("目前裝置密語", {
        selector: "#export-device-password",
      }),
      "wrong-password",
    );
    await user.type(
      screen.getByLabelText("備份檔密碼", {
        selector: "#export-backup-password",
      }),
      "backup-password",
    );
    await user.click(screen.getByRole("button", { name: "匯出加密備份" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("匯出失敗");
    expect(createObjectURL).not.toHaveBeenCalled();

    await user.clear(
      screen.getByLabelText("目前裝置密語", {
        selector: "#export-device-password",
      }),
    );
    await user.type(
      screen.getByLabelText("目前裝置密語", {
        selector: "#export-device-password",
      }),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "匯出加密備份" }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));

    expect(downloads[0]).toMatch(
      /^parent-teacher-navigator-backup-\d{4}-\d{2}-\d{2}\.json$/,
    );
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:encrypted-backup");
  });

  it("does not download after pagehide interrupts export password verification", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => "blob:must-not-download");
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await user.click(
      await screen.findByRole("button", { name: "只存這台裝置（建議先用）" }),
    );
    await openDataManagement(user);
    await user.type(
      screen.getByLabelText("目前裝置密語", {
        selector: "#export-device-password",
      }),
      "teacher-passphrase",
    );
    await user.type(
      screen.getByLabelText("備份檔密碼", {
        selector: "#export-backup-password",
      }),
      "backup-password",
    );
    const originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    const gate = deferred();
    const decrypt = vi
      .spyOn(crypto.subtle, "decrypt")
      .mockImplementation(async (...args) => {
        await gate.promise;
        return originalDecrypt(...args);
      });

    await user.click(screen.getByRole("button", { name: "匯出加密備份" }));
    await waitFor(() => expect(decrypt).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    gate.resolve();
    await act(async () => {
      await gate.promise;
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
  });

  it("previews a localId conflict and replaces atomically only after re-verification", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    await saveDevicePasswordVerifier(window.localStorage, password);
    const vault = new LocalVault(`conflict-import-${crypto.randomUUID()}`);
    const old = createEmptyCase("same-local-id", new Date(0).toISOString());
    old.observableFacts = "原本案件";
    await vault.save(old, password);
    const replacement = {
      ...old,
      observableFacts: "備份中的新案件",
      updatedAt: new Date(1).toISOString(),
    };
    const source = await exportEncryptedCaseBackup(
      [replacement],
      "backup-password",
    );

    render(<AppShell vault={vault} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await openDataManagement(user);
    await user.upload(
      screen.getByLabelText("備份檔"),
      new File([source], "backup.json", { type: "application/json" }),
    );
    await user.type(
      screen.getByLabelText("備份檔密碼", {
        selector: "#import-backup-password",
      }),
      "backup-password",
    );
    await user.type(
      screen.getByLabelText("目前裝置密語", {
        selector: "#replace-device-password",
      }),
      "wrong-password",
    );
    await user.click(screen.getByRole("button", { name: "檢查備份" }));

    expect(await screen.findByText(/備份共 1 筆.*衝突 1 筆/)).toBeVisible();
    expect((await vault.list(password))[0]?.observableFacts).toBe("原本案件");
    await user.click(
      screen.getByRole("button", { name: "確認取代全部本機案件" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("匯入失敗");
    expect((await vault.list(password))[0]?.observableFacts).toBe("原本案件");

    const currentPassword = screen.getByLabelText("目前裝置密語", {
      selector: "#replace-device-password",
    });
    await user.clear(currentPassword);
    await user.type(currentPassword, password);
    await user.click(screen.getByRole("button", { name: "檢查備份" }));
    await user.click(
      await screen.findByRole("button", {
        name: "確認取代全部本機案件",
      }),
    );

    await waitFor(() =>
      expect(vault.list(password)).resolves.toEqual([
        expect.objectContaining({ observableFacts: "備份中的新案件" }),
      ]),
    );
  });

  it("does not replace home data after pagehide interrupts import re-verification", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    await saveDevicePasswordVerifier(window.localStorage, password);
    const vault = new LocalVault(`hidden-import-${crypto.randomUUID()}`);
    const old = createEmptyCase("same-id", new Date(0).toISOString());
    old.observableFacts = "應保留的原資料";
    await vault.save(old, password);
    const replacement = {
      ...old,
      observableFacts: "不得寫入的新資料",
      updatedAt: new Date(1).toISOString(),
    };
    const source = await exportEncryptedCaseBackup(
      [replacement],
      "backup-password",
    );
    render(<AppShell vault={vault} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await openDataManagement(user);
    await user.upload(
      screen.getByLabelText("備份檔"),
      new File([source], "backup.json", { type: "application/json" }),
    );
    await user.type(
      screen.getByLabelText("備份檔密碼", {
        selector: "#import-backup-password",
      }),
      "backup-password",
    );
    await user.type(
      screen.getByLabelText("目前裝置密語", {
        selector: "#replace-device-password",
      }),
      password,
    );
    await user.click(screen.getByRole("button", { name: "檢查備份" }));
    await screen.findByText(/備份共 1 筆.*衝突 1 筆/);
    const originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    const gate = deferred();
    const decrypt = vi
      .spyOn(crypto.subtle, "decrypt")
      .mockImplementation(async (...args) => {
        await gate.promise;
        return originalDecrypt(...args);
      });

    await user.click(
      screen.getByRole("button", { name: "確認取代全部本機案件" }),
    );
    await waitFor(() => expect(decrypt).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    gate.resolve();
    await act(async () => {
      await gate.promise;
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    await expect(vault.list(password)).resolves.toMatchObject([
      { localId: "same-id", observableFacts: "應保留的原資料" },
    ]);
    expect(
      screen.getByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
  });

  it("queues a synced tombstone before permanently deleting one local event", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    await saveDevicePasswordVerifier(window.localStorage, password);
    window.localStorage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "local-only");
    const vault = new LocalVault(`single-delete-${crypto.randomUUID()}`);
    const queue = new SyncQueue(`single-delete-queue-${crypto.randomUUID()}`);
    const item = createEmptyCase(
      crypto.randomUUID(),
      new Date(0).toISOString(),
    );
    item.cloudEventId = item.localId;
    item.status = "contacted";
    await vault.save(item, password);
    const enqueue = vi.spyOn(queue, "enqueue");
    const remove = vi.spyOn(vault, "delete");

    render(<AppShell vault={vault} queue={queue} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await user.click(
      await screen.findByRole("button", {
        name: /永久刪除/,
      }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "未分類事件｜1月1日｜代碼",
    );
    await user.click(screen.getByRole("button", { name: "永久刪除這筆事件" }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith(item.localId));
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "DELETE",
        path: `/api/events/${item.cloudEventId}`,
      }),
    );
    expect(enqueue.mock.invocationCallOrder[0]).toBeLessThan(
      remove.mock.invocationCallOrder[0],
    );
    await expect(vault.load(item.localId, password)).resolves.toBeNull();
  });

  it("keeps every local byte when cloud workspace deletion fails", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    const token = "workspace-secret-token-that-is-long-enough";
    await saveDevicePasswordVerifier(window.localStorage, password);
    window.localStorage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "enabled");
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(await encryptJson(token, password)),
    );
    const vault = new LocalVault(`cloud-clear-fail-${crypto.randomUUID()}`);
    const item = createEmptyCase("must-remain", new Date(0).toISOString());
    await vault.save(item, password);
    const fetcher = vi.fn(
      async () => new Response(null, { status: 503 }),
    ) as typeof fetch;

    render(<AppShell vault={vault} fetcher={fetcher} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await openDataManagement(user);
    await user.click(
      screen.getByRole("button", {
        name: "刪除雲端與這台裝置的全部資料",
      }),
    );
    await user.type(
      screen.getByLabelText("輸入「刪除全部資料」以確認"),
      "刪除全部資料",
    );
    await user.click(screen.getByRole("button", { name: "確認刪除全部資料" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "雲端資料尚未刪除，本機資料保持不變，請稍後再試。",
    );
    await expect(vault.list(password)).resolves.toMatchObject([
      { localId: "must-remain" },
    ]);
    expect(
      window.localStorage.getItem(DEVICE_PASSWORD_STORAGE_KEY),
    ).not.toBeNull();
  });

  it("disables cloud deletion while offline", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    await saveDevicePasswordVerifier(window.localStorage, password);
    window.localStorage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "enabled");
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(
        await encryptJson(
          "workspace-secret-token-that-is-long-enough",
          password,
        ),
      ),
    );
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    render(<AppShell />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await openDataManagement(user);

    expect(
      screen.getByRole("button", {
        name: "刪除雲端與這台裝置的全部資料",
      }),
    ).toBeDisabled();
    expect(
      screen.getByText("目前離線，請連線後再刪除雲端資料。"),
    ).toBeVisible();
  });

  it("reports remote success honestly when local cleanup then fails", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    await saveDevicePasswordVerifier(window.localStorage, password);
    window.localStorage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "enabled");
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(
        await encryptJson(
          "workspace-secret-token-that-is-long-enough",
          password,
        ),
      ),
    );
    const vault = new LocalVault(`partial-clear-${crypto.randomUUID()}`);
    vi.spyOn(vault, "destroy").mockRejectedValue(new Error("local failure"));
    const fetcher = vi.fn(
      async () => new Response(null, { status: 204 }),
    ) as typeof fetch;

    render(<AppShell vault={vault} fetcher={fetcher} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await openDataManagement(user);
    await user.click(
      screen.getByRole("button", {
        name: "刪除雲端與這台裝置的全部資料",
      }),
    );
    await user.type(
      screen.getByLabelText("輸入「刪除全部資料」以確認"),
      "刪除全部資料",
    );
    await user.click(screen.getByRole("button", { name: "確認刪除全部資料" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "雲端資料已刪除，但本機案件未能清除；可再次執行只清除此裝置。",
    );
    expect(fetcher).toHaveBeenCalledWith(
      "/api/workspaces",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(window.localStorage.getItem(DEVICE_PASSWORD_STORAGE_KEY)).toBeNull();
  });

  it("continues clearing sensitive local data and reports the exact residual when a ptn cache fails", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    await saveDevicePasswordVerifier(window.localStorage, password);
    window.localStorage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "local-only");
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(
        await encryptJson(
          "workspace-secret-token-that-is-long-enough",
          password,
        ),
      ),
    );
    const name = `cache-clear-fail-${crypto.randomUUID()}`;
    const vault = new LocalVault(name);
    const item = createEmptyCase(
      "must-remain-local",
      new Date(0).toISOString(),
    );
    await vault.save(item, password);
    vi.stubGlobal("caches", {
      keys: vi.fn(async () => ["ptn-shell-v1", "unrelated-cache"]),
      delete: vi
        .fn()
        .mockRejectedValueOnce(new Error("cache failure"))
        .mockResolvedValue(true),
    });

    render(<AppShell vault={vault} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await openDataManagement(user);
    await user.click(screen.getByRole("button", { name: "只清除這台裝置" }));
    await user.type(
      screen.getByLabelText("輸入「只清除此裝置」以確認"),
      "只清除此裝置",
    );
    await user.click(screen.getByRole("button", { name: "確認只清除此裝置" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "PWA 快取未能清除",
    );
    await expect(new LocalVault(name).listIds()).resolves.toEqual([]);
    expect(window.localStorage.getItem(DEVICE_PASSWORD_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBeNull();

    await user.click(screen.getByRole("button", { name: "確認只清除此裝置" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("uses residual setup ids and rolls back recovery when pagehide interrupts encryption", async () => {
    const name = `hidden-setup-recovery-${crypto.randomUUID()}`;
    const oldPassword = "原裝置密語 安全保留 十二字元";
    const initialVault = new LocalVault(name);
    const old = createEmptyCase("same-id", new Date(0).toISOString());
    old.observableFacts = "殘留的原始加密案件";
    await initialVault.save(old, oldPassword);
    const rawBefore = await initialVault.readAllRaw();
    const replacement = {
      ...old,
      observableFacts: "不得寫入的復原案件",
      updatedAt: new Date(1).toISOString(),
    };
    const source = await exportEncryptedCaseBackup(
      [replacement],
      "backup-password",
    );
    const gate = deferred();
    let encryptionStarted = false;
    const recoveryVault = new LocalVault(name, {
      encryptJson: async (value, password) => {
        encryptionStarted = true;
        await gate.promise;
        return encryptJson(value, password);
      },
      decryptJson,
    });
    const user = userEvent.setup();

    render(<AppShell vault={recoveryVault} />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.click(screen.getByText("已有備份？從加密備份復原"));
    await user.upload(
      screen.getByLabelText("備份檔"),
      new File([source], "backup.json", { type: "application/json" }),
    );
    await user.type(screen.getByLabelText("備份檔密碼"), "backup-password");
    await user.type(
      screen.getByLabelText("新裝置密語"),
      "森林微風 星光河岸 安靜書桌",
    );
    await user.type(
      screen.getByLabelText("確認新裝置密語"),
      "森林微風 星光河岸 安靜書桌",
    );
    await user.click(screen.getByRole("button", { name: "檢查備份" }));
    expect(await screen.findByText(/備份共 1 筆.*衝突 1 筆/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "確認匯入並建立裝置密語" }),
    );
    await waitFor(() => expect(encryptionStarted).toBe(true));

    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    gate.resolve();
    await act(async () => {
      await gate.promise;
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(await initialVault.readAllRaw()).toBe(rawBefore);
    expect(window.localStorage.getItem(DEVICE_PASSWORD_STORAGE_KEY)).toBeNull();
    await expect(initialVault.list(oldPassword)).resolves.toMatchObject([
      { localId: "same-id", observableFacts: "殘留的原始加密案件" },
    ]);
    expect(screen.getByRole("heading", { name: "設定裝置密語" })).toBeVisible();
  });

  it("locks immediately from a case screen and removes sensitive text from the DOM", async () => {
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await user.click(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    );
    await user.type(screen.getByLabelText("學生姓名"), "王小明");
    await user.type(
      screen.getByLabelText("可觀察事實"),
      "王小明今天沒有交作業",
    );
    await screen.findByText("已安全儲存在這台裝置");

    await user.click(screen.getByRole("button", { name: "立即鎖定" }));

    expect(
      await screen.findByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent("王小明");
    expect(document.body).not.toHaveTextContent("今天沒有交作業");
    expect(
      screen.queryByRole("button", { name: "立即鎖定" }),
    ).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await user.click(await screen.findByRole("button", { name: /繼續填寫/ }));
    expect(screen.getByLabelText("學生姓名")).toHaveValue("王小明");
    expect(screen.getByLabelText("可觀察事實")).toHaveValue(
      "王小明今天沒有交作業",
    );
  });

  it("uses the same private-state clearing path when the document becomes hidden", async () => {
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await user.click(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    );
    await user.type(screen.getByLabelText("學生姓名"), "背景鎖定學生");

    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));

    expect(
      await screen.findByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent("背景鎖定學生");
    hidden.mockRestore();
  });

  it("does not finish unlocking when pagehide fires while the vault is still loading", async () => {
    const user = userEvent.setup();
    const vault = new LocalVault(`pending-unlock-${crypto.randomUUID()}`);
    let resolveCases!: (items: never[]) => void;
    const pendingCases = new Promise<never[]>((resolve) => {
      resolveCases = resolve;
    });
    vi.spyOn(vault, "list").mockReturnValue(pendingCases);

    render(<AppShell vault={vault} />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await waitFor(() => expect(vault.list).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    resolveCases([]);

    expect(
      await screen.findByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "建立新的溝通事件" }),
    ).not.toBeInTheDocument();
  });

  it("requires a fresh submit after pagehide interrupts deferred verifier creation", async () => {
    const user = userEvent.setup();
    const originalEncrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const encrypt = vi
      .spyOn(crypto.subtle, "encrypt")
      .mockImplementation(async (...args) => {
        await blocked;
        return originalEncrypt(...args);
      });

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await waitFor(() => expect(encrypt).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await act(async () => {
      release();
      await blocked;
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(
      await screen.findByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "建立新的溝通事件" }),
    ).not.toBeInTheDocument();
  });

  it("requires a fresh submit after visibility loss interrupts deferred verifier checking", async () => {
    const password = "teacher-passphrase";
    await saveDevicePasswordVerifier(window.localStorage, password);
    const originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const decrypt = vi
      .spyOn(crypto.subtle, "decrypt")
      .mockImplementation(async (...args) => {
        await blocked;
        return originalDecrypt(...args);
      });
    const user = userEvent.setup();

    render(<AppShell />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await waitFor(() => expect(decrypt).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await act(async () => {
      release();
      await blocked;
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(
      screen.getByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "建立新的溝通事件" }),
    ).not.toBeInTheDocument();
  });

  it("locks through pagehide and clears the current case screen", async () => {
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await user.click(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    );
    await user.type(screen.getByLabelText("老師感受"), "pagehide 敏感內容");

    window.dispatchEvent(new PageTransitionEvent("pagehide"));

    expect(
      await screen.findByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent("pagehide 敏感內容");
  });

  it("locks after fifteen idle minutes and resets on pointer, keyboard, and touch activity", async () => {
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    expect(
      await screen.findByRole("button", { name: "立即鎖定" }),
    ).toBeVisible();

    vi.useFakeTimers();
    act(() => window.dispatchEvent(new PointerEvent("pointerdown")));
    act(() => vi.advanceTimersByTime(14 * 60 * 1_000));
    act(() => window.dispatchEvent(new KeyboardEvent("keydown")));
    act(() => vi.advanceTimersByTime(14 * 60 * 1_000));
    act(() => window.dispatchEvent(new TouchEvent("touchstart")));
    act(() => vi.advanceTimersByTime(15 * 60 * 1_000 - 1));
    expect(screen.getByRole("button", { name: "立即鎖定" })).toBeVisible();

    act(() => vi.advanceTimersByTime(1));
    expect(
      screen.getByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
  });

  it("does not continue a pending workspace flush after the session locks", async () => {
    const user = userEvent.setup();
    const queue = new SyncQueue(`test-lock-flush-${crypto.randomUUID()}`);
    let resolveToken!: (token: string) => void;
    const pendingToken = new Promise<string>((resolve) => {
      resolveToken = resolve;
    });
    const workspaceClient = {
      ensureToken: vi.fn(() => pendingToken),
    } as unknown as WorkspaceClient;
    const flush = vi.spyOn(queue, "flush");
    window.localStorage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "enabled");

    render(<AppShell queue={queue} workspaceClient={workspaceClient} />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await waitFor(() =>
      expect(workspaceClient.ensureToken).toHaveBeenCalledTimes(1),
    );
    await user.click(screen.getByRole("button", { name: "立即鎖定" }));

    await act(async () => {
      resolveToken("workspace-secret-token-that-is-long-enough");
      await pendingToken;
      await Promise.resolve();
    });

    expect(
      screen.getByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
    expect(flush).not.toHaveBeenCalled();
  });

  it("aborts a pending queue request on lock and never starts the next queued request", async () => {
    const user = userEvent.setup();
    const queue = new SyncQueue(`test-abort-flush-${crypto.randomUUID()}`);
    for (const index of [1, 2]) {
      await queue.enqueue({
        id: crypto.randomUUID(),
        method: "POST",
        path: "/api/events",
        body: {
          eventId: `018f47a8-7b2c-7e64-8f5f-1bb77c4d8f3${index}`,
          category: "learning",
          status: "contacted",
          followUpAt: null,
          clientUpdatedAt: "2026-08-01T00:00:00.000Z",
        },
      });
    }
    const workspaceClient = {
      ensureToken: vi.fn(
        async () => "workspace-secret-token-that-is-long-enough",
      ),
    } as unknown as WorkspaceClient;
    const fetcher = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    window.localStorage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "enabled");

    render(
      <AppShell
        queue={queue}
        workspaceClient={workspaceClient}
        fetcher={fetcher}
      />,
    );
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "立即鎖定" }));

    await waitFor(() => expect(queue.size()).resolves.toBe(2));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
  });

  it("stays offline after setup until the teacher explicitly chooses anonymous sync", async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn<typeof fetch>();

    render(<AppShell fetcher={fetcher} />);

    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));

    expect(
      await screen.findByRole("heading", { name: "資料要怎麼保存？" }),
    ).toBeVisible();
    await user.click(screen.getByText("查看傳送資料細節"));
    expect(screen.getByText(/eventId.*category.*status/)).toBeVisible();
    expect(screen.getByText(/followUpAt.*clientUpdatedAt/)).toBeVisible();
    expect(screen.getByText(/Cloudflare Workers.*Neon/)).toBeVisible();
    expect(
      screen.getByText(/不會傳送姓名、事件內文、溝通草稿或家長回應/),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "只存這台裝置（建議先用）" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "啟用匿名同步" })).toBeVisible();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("requires the stored verifier after a new app session", async () => {
    const user = userEvent.setup();
    const firstSession = render(<AppShell />);

    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await screen.findByRole("button", { name: "建立新的溝通事件" });

    firstSession.unmount();
    render(<AppShell />);

    expect(
      await screen.findByRole("heading", { name: "解鎖親師導航員" }),
    ).toBeVisible();
    await user.type(screen.getByLabelText("裝置密語"), "incorrect-teacher-key");
    await user.click(screen.getByRole("button", { name: "解鎖" }));

    expect(await screen.findByText("請等待 1 秒後再試。")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "建立新的溝通事件" }),
    ).not.toBeInTheDocument();
  });

  it("keeps legacy token users enabled without creating a replacement workspace", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    await saveDevicePasswordVerifier(window.localStorage, password);
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(
        await encryptJson(
          "workspace-secret-token-that-is-long-enough",
          password,
        ),
      ),
    );
    const fetcher = vi.fn<typeof fetch>();

    render(<AppShell fetcher={fetcher} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));

    expect(await screen.findByText(/資料模式：匿名同步已啟用/)).toBeVisible();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps the progressive unlock wait across a fresh render without retaining the candidate", async () => {
    const storage = window.localStorage;
    const password = "teacher-passphrase";
    const wrongCandidate = "wrong-river-moon-key";
    await saveDevicePasswordVerifier(storage, password);
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const user = userEvent.setup();

    const firstRender = render(<AppShell />);
    await screen.findByRole("heading", { name: "解鎖親師導航員" });
    await user.type(screen.getByLabelText("裝置密語"), wrongCandidate);
    await user.click(screen.getByRole("button", { name: "解鎖" }));

    expect(await screen.findByText("請等待 1 秒後再試。")).toBeVisible();
    const storedValues = Array.from({ length: storage.length }, (_, index) => {
      const key = storage.key(index);
      return key === null ? "" : (storage.getItem(key) ?? "");
    }).join("\n");
    expect(storedValues).not.toContain(wrongCandidate);

    firstRender.unmount();
    const secondRender = render(<AppShell />);
    expect(await screen.findByText("請等待 1 秒後再試。")).toBeVisible();
    expect(screen.getByRole("button", { name: "解鎖" })).toBeDisabled();

    secondRender.unmount();
    now = 11_001;
    render(<AppShell />);
    await screen.findByRole("heading", { name: "解鎖親師導航員" });
    await user.type(screen.getByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));

    expect(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    ).toBeVisible();
  });

  it("unlocks an existing version-one verifier whose password predates the stronger setup rule", async () => {
    const legacyPassword = "1234567890";
    window.localStorage.setItem(
      DEVICE_PASSWORD_STORAGE_KEY,
      JSON.stringify(
        await encryptJson(
          {
            product: "parent-teacher-navigator",
            kind: "local-device-verifier",
            version: 1,
          },
          legacyPassword,
        ),
      ),
    );
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "解鎖親師導航員" });
    await user.type(screen.getByLabelText("裝置密語"), legacyPassword);
    expect(screen.getByRole("button", { name: "解鎖" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "解鎖" }));

    expect(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    ).toBeVisible();
  });

  it("disables whitespace-only passwords and submits setup with Enter", async () => {
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });

    const passwordInput = screen.getByLabelText("裝置密語");
    const confirmationInput = screen.getByLabelText("確認裝置密語");
    const submit = screen.getByRole("button", { name: "設定裝置密語" });

    await user.type(passwordInput, "          ");
    await user.type(confirmationInput, "          ");
    expect(submit).toBeDisabled();

    await user.clear(passwordInput);
    await user.clear(confirmationInput);
    await user.type(passwordInput, "teacher-passphrase");
    await user.type(confirmationInput, "teacher-passphrase{Enter}");

    expect(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    ).toBeVisible();
  });

  it("explains the twelve-character passphrase rule and blocks weak setup values", async () => {
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });

    const passwordInput = screen.getByLabelText("裝置密語");
    const confirmationInput = screen.getByLabelText("確認裝置密語");
    const submit = screen.getByRole("button", { name: "設定裝置密語" });

    expect(passwordInput).toHaveAttribute("minlength", "12");
    expect(
      screen.getByText(/至少 12 個非空白字元.*多個容易記住的詞/),
    ).toBeVisible();
    await user.type(passwordInput, "passwordpassword");
    await user.type(confirmationInput, "passwordpassword");
    expect(submit).toBeDisabled();
  });

  it("requires an anonymous preview before draft generation", async () => {
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await user.click(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    );
    await user.type(screen.getByLabelText("學生姓名"), "王小明");
    await user.type(
      screen.getByLabelText("可觀察事實"),
      "王小明連續兩天未交作業",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByLabelText("LINE"));
    await user.click(screen.getByLabelText("共同合作"));
    await user.click(screen.getByLabelText("學習"));
    await user.type(
      screen.getByLabelText("希望形成的合作行動"),
      "一起安排補交時間",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));

    expect(screen.getByText(/學生 A連續兩天未交作業/)).toBeVisible();
    expect(screen.getByRole("button", { name: "產生溝通草稿" })).toBeDisabled();
    await user.click(screen.getByLabelText("我已確認匿名內容"));
    expect(screen.getByRole("button", { name: "產生溝通草稿" })).toBeEnabled();
  });

  it("blocks draft generation until detected phone data is removed and reconfirmed", async () => {
    const user = userEvent.setup();

    render(<AppShell />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await user.click(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    );
    await user.type(screen.getByLabelText("學生姓名"), "王小明");
    await user.type(
      screen.getByLabelText("可觀察事實"),
      "王小明連續兩天未交作業，聯絡電話0912-345-678",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByLabelText("LINE"));
    await user.click(screen.getByLabelText("共同合作"));
    await user.click(screen.getByLabelText("學習"));
    await user.type(
      screen.getByLabelText("希望形成的合作行動"),
      "一起安排補交時間",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));

    expect(screen.getByRole("alert")).toHaveTextContent("仍偵測到可辨識資訊");
    const generate = screen.getByRole("button", { name: "產生溝通草稿" });
    await user.click(screen.getByLabelText("我已確認匿名內容"));
    expect(generate).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "回到方式與目標" }));
    await user.click(screen.getByRole("button", { name: "回到釐清事實" }));
    await user.clear(screen.getByLabelText("可觀察事實"));
    await user.type(
      screen.getByLabelText("可觀察事實"),
      "王小明連續兩天未交作業",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByRole("button", { name: "下一步" }));

    expect(screen.getByLabelText("我已確認匿名內容")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "產生溝通草稿" })).toBeDisabled();
    await user.click(screen.getByLabelText("我已確認匿名內容"));
    expect(screen.getByRole("button", { name: "產生溝通草稿" })).toBeEnabled();
  });

  it("preserves a Taiwan follow-up calendar date without UTC rollback", async () => {
    const previousTimeZone = process.env.TZ;
    process.env.TZ = "Asia/Taipei";
    const user = userEvent.setup();
    const autosave = vi.fn(async (item: ReturnType<typeof createEmptyCase>) => {
      void item;
    });

    try {
      render(
        <CaseFlow
          password="teacher-passphrase"
          onAutosave={autosave}
          onComplete={() => undefined}
        />,
      );
      await user.type(screen.getByLabelText("學生姓名"), "王小明");
      await user.type(
        screen.getByLabelText("可觀察事實"),
        "王小明連續兩天未交作業",
      );
      await user.click(screen.getByRole("button", { name: "下一步" }));
      await user.click(screen.getByLabelText("LINE"));
      await user.click(screen.getByLabelText("共同合作"));
      await user.click(screen.getByLabelText("學習"));
      await user.type(
        screen.getByLabelText("希望形成的合作行動"),
        "一起安排補交時間",
      );
      await user.click(screen.getByRole("button", { name: "下一步" }));
      await user.click(screen.getByLabelText("我已確認匿名內容"));
      await user.click(screen.getByRole("button", { name: "產生溝通草稿" }));
      await user.click(screen.getByRole("button", { name: "溫和版" }));
      await user.click(
        screen.getByRole("button", { name: "已聯絡，記錄結果" }),
      );
      await user.selectOptions(
        screen.getByLabelText("聯絡結果"),
        "no_response",
      );

      const followUpDate = screen.getByLabelText("追蹤日期");
      fireEvent.change(followUpDate, { target: { value: "2026-08-15" } });

      expect(followUpDate).toHaveValue("2026-08-15");
      await waitFor(() => {
        expect(autosave.mock.calls.at(-1)?.[0].followUpAt).toBe("2026-08-15");
      });
    } finally {
      process.env.TZ = previousTimeZone;
    }
  });

  it("loads encrypted local cases after unlock and reopens preserved fields", async () => {
    const password = "teacher-passphrase";
    const user = userEvent.setup();
    const vault = new LocalVault(`test-app-recovery-${crypto.randomUUID()}`);
    const item = createEmptyCase("case-preserved", new Date(0).toISOString());
    item.studentName = "王小明";
    item.observableFacts = "王小明連續兩天未交作業";
    item.channel = "line";
    item.followUpAt = "2026-08-15";
    await saveDevicePasswordVerifier(window.localStorage, password);
    await vault.save(item, password);

    render(<AppShell vault={vault} />);
    await user.type(
      await screen.findByLabelText("裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "解鎖" }));

    const open = await screen.findByRole("button", {
      name: /繼續填寫|開啟事件/,
    });
    expect(
      screen.queryByText("王小明連續兩天未交作業"),
    ).not.toBeInTheDocument();
    await user.click(open);

    expect(screen.getByLabelText("學生姓名")).toHaveValue("王小明");
    expect(screen.getByLabelText("可觀察事實")).toHaveValue(
      "王小明連續兩天未交作業",
    );
  });

  it("requires a channel, communication purpose, and action before preview", async () => {
    const user = userEvent.setup();

    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => undefined}
        onComplete={() => undefined}
      />,
    );
    await user.type(
      screen.getByLabelText("可觀察事實"),
      "學生連續兩天未交作業",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));

    const next = screen.getByRole("button", { name: "下一步" });
    await user.click(screen.getByLabelText("LINE"));
    expect(next).toBeDisabled();
    await user.click(screen.getByLabelText("共同合作"));
    expect(next).toBeDisabled();
    await user.type(
      screen.getByLabelText("希望形成的合作行動"),
      "一起安排補交時間",
    );
    expect(next).toBeDisabled();
    await user.click(screen.getByLabelText("學習"));
    expect(next).toBeEnabled();
  });

  it("saves a complete case, returns home, and restores it in a new session", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    const vault = new LocalVault(`test-complete-flow-${crypto.randomUUID()}`);
    const queue = new SyncQueue(`test-sync-flow-${crypto.randomUUID()}`);
    const token = "workspace-secret-token-that-is-long-enough";
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (input === "/api/workspaces") {
        return Response.json({ token }, { status: 201 });
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const firstSession = render(
      <AppShell vault={vault} queue={queue} fetcher={fetcher} />,
    );

    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), password);
    await user.type(screen.getByLabelText("確認裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    expect(
      await screen.findByRole("button", { name: "立即鎖定" }),
    ).toBeVisible();
    await user.click(
      await screen.findByRole("button", { name: "啟用匿名同步" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "建立新的溝通事件" }),
    );
    expect(screen.getByRole("button", { name: "立即鎖定" })).toBeVisible();
    await user.type(screen.getByLabelText("學生姓名"), "王小明");
    await user.type(
      screen.getByLabelText("可觀察事實"),
      "王小明連續兩天未交作業",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByRole("button", { name: "立即鎖定" })).toBeVisible();
    await user.click(screen.getByLabelText("LINE"));
    await user.click(screen.getByLabelText("共同合作"));
    await user.click(screen.getByLabelText("學習"));
    await user.type(
      screen.getByLabelText("希望形成的合作行動"),
      "一起安排補交時間",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByRole("button", { name: "立即鎖定" })).toBeVisible();
    await user.click(screen.getByLabelText("我已確認匿名內容"));
    await user.click(screen.getByRole("button", { name: "產生溝通草稿" }));
    expect(screen.getByRole("button", { name: "立即鎖定" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "協作版" }));
    await user.click(screen.getByRole("button", { name: "已聯絡，記錄結果" }));
    expect(screen.getByRole("button", { name: "立即鎖定" })).toBeVisible();

    const save = screen.getByRole("button", { name: "完成本次紀錄" });
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("聯絡結果"), "consensus");
    await user.type(
      screen.getByLabelText("家長回應"),
      "家長表示會陪孩子完成作業",
    );
    await user.type(screen.getByLabelText("雙方約定"), "週五前完成兩份作業");
    await user.type(screen.getByLabelText("老師下一步"), "週五放學前再次確認");
    fireEvent.change(screen.getByLabelText("追蹤日期"), {
      target: { value: "2026-08-15" },
    });
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);

    expect(
      await screen.findByRole("heading", { name: "親師導航員" }),
    ).toBeVisible();
    expect(await screen.findByText(/持續觀察/)).toBeVisible();
    await waitFor(async () => expect(await queue.size()).toBe(0));
    const eventCalls = vi
      .mocked(fetcher)
      .mock.calls.filter(([path]) => String(path).startsWith("/api/events"));
    expect(eventCalls.length).toBeGreaterThanOrEqual(1);
    expect(
      eventCalls.every(
        ([, options]) =>
          (options?.headers as Record<string, string>)["x-workspace-token"] ===
          token,
      ),
    ).toBe(true);
    const uploaded = JSON.stringify(eventCalls);
    expect(uploaded).not.toContain("王小明");
    expect(uploaded).not.toContain("連續兩天未交作業");
    const saved = (await vault.list(password))[0];
    expect(saved).toMatchObject({
      studentName: "王小明",
      communicationGoal: "collaborate",
      desiredAction: "一起安排補交時間",
      parentResponse: "家長表示會陪孩子完成作業",
      agreement: "週五前完成兩份作業",
      nextAction: "週五放學前再次確認",
      followUpAt: "2026-08-15",
      contactOutcome: "consensus",
      status: "observing",
    });

    firstSession.unmount();
    vi.mocked(fetcher).mockClear();
    render(<AppShell vault={vault} queue={queue} fetcher={fetcher} />);
    await user.type(
      await screen.findByLabelText("裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await user.click(
      await screen.findByRole("button", {
        name: /從頭檢視/,
      }),
    );

    expect(screen.getByLabelText("學生姓名")).toHaveValue("王小明");
    expect(screen.getByLabelText("可觀察事實")).toHaveValue(
      "王小明連續兩天未交作業",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByLabelText("學習")).toBeDisabled();
    expect(screen.getByText("事件分類同步後不可修改")).toBeVisible();
    expect(screen.getByLabelText("學習")).toBeChecked();
    expect(screen.getByLabelText("行為")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByLabelText("我已確認匿名內容"));
    await user.click(screen.getByRole("button", { name: "產生溝通草稿" }));
    await user.click(screen.getByRole("button", { name: "協作版" }));
    await user.click(screen.getByRole("button", { name: "已聯絡，記錄結果" }));
    fireEvent.change(screen.getByLabelText("追蹤日期"), {
      target: { value: "2026-09-01" },
    });
    const update = screen.getByRole("button", {
      name: "完成本次紀錄",
    });
    await waitFor(() => expect(update).toBeEnabled());
    await user.click(update);
    await screen.findByRole("heading", { name: "親師導航員" });
    await waitFor(async () => expect(await queue.size()).toBe(0));
    const updateCalls = vi
      .mocked(fetcher)
      .mock.calls.filter(([path]) => String(path).startsWith("/api/events"));
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0]?.[1]?.method).toBe("PATCH");
    const updateBody = JSON.parse(String(updateCalls[0]?.[1]?.body)) as {
      followUpAt: string;
      category?: unknown;
    };
    expect(updateBody.followUpAt).toBe("2026-09-01");
    expect(updateBody).not.toHaveProperty("category");
  });

  it("completes the full local flow without creating a token or queue item", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    const vault = new LocalVault(`test-local-only-${crypto.randomUUID()}`);
    const queue = new SyncQueue(`test-local-only-${crypto.randomUUID()}`);
    const fetcher = vi.fn<typeof fetch>();

    render(<AppShell vault={vault} queue={queue} fetcher={fetcher} />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), password);
    await user.type(screen.getByLabelText("確認裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await user.click(
      await screen.findByRole("button", { name: "只存這台裝置（建議先用）" }),
    );
    await user.click(
      screen.getByRole("button", {
        name: "建立新的溝通事件",
      }),
    );
    await user.type(
      screen.getByLabelText("可觀察事實"),
      "學生連續兩天未交作業",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByLabelText("LINE"));
    await user.click(screen.getByLabelText("共同合作"));
    await user.click(screen.getByLabelText("學習"));
    await user.type(
      screen.getByLabelText("希望形成的合作行動"),
      "一起安排補交時間",
    );
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByLabelText("我已確認匿名內容"));
    await user.click(screen.getByRole("button", { name: "產生溝通草稿" }));
    await user.click(screen.getByRole("button", { name: "協作版" }));
    await user.click(screen.getByRole("button", { name: "已聯絡，記錄結果" }));
    await user.selectOptions(screen.getByLabelText("聯絡結果"), "consensus");
    await user.type(screen.getByLabelText("家長回應"), "願意陪伴完成");
    await user.type(screen.getByLabelText("雙方約定"), "週五前完成");
    await user.type(screen.getByLabelText("老師下一步"), "下週再次確認");
    fireEvent.change(screen.getByLabelText("追蹤日期"), {
      target: { value: "2026-08-15" },
    });
    const save = screen.getByRole("button", { name: "完成本次紀錄" });
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);

    expect(await screen.findByText(/資料模式：只存這台裝置/)).toBeVisible();
    expect(await screen.findByText(/持續觀察/)).toBeVisible();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await queue.size()).toBe(0);
    expect((await vault.list(password))[0]?.cloudEventId).toBeNull();
  });

  it("does not backfill existing local cases when sync is first enabled", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    const vault = new LocalVault(`test-no-backfill-${crypto.randomUUID()}`);
    const queue = new SyncQueue(`test-no-backfill-${crypto.randomUUID()}`);
    const existingId = crypto.randomUUID();
    const existingTime = "2026-08-01T00:00:00.000Z";
    const existing = {
      ...createEmptyCase(existingId, existingTime),
      observableFacts: "學生連續兩天未交作業",
      channel: "line" as const,
      communicationGoal: "collaborate" as const,
      category: "learning" as const,
      desiredAction: "一起安排補交時間",
      status: "contacted" as const,
      followUpAt: "2026-08-15",
    };
    await saveDevicePasswordVerifier(window.localStorage, password);
    await vault.save(existing, password);
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (input === "/api/workspaces") {
        return Response.json(
          { token: "workspace-secret-token-that-is-long-enough" },
          { status: 201 },
        );
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(<AppShell vault={vault} queue={queue} fetcher={fetcher} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await user.click(
      await screen.findByRole("button", { name: "啟用匿名同步" }),
    );
    await waitFor(() =>
      expect(
        vi
          .mocked(fetcher)
          .mock.calls.filter(([path]) => path === "/api/workspaces"),
      ).toHaveLength(1),
    );

    expect(
      vi
        .mocked(fetcher)
        .mock.calls.filter(([path]) => String(path).startsWith("/api/events")),
    ).toHaveLength(0);
    expect(await queue.size()).toBe(0);
    expect((await vault.list(password))[0]?.cloudEventId).toBeNull();
  });

  it("keeps a disabled queue offline and resumes it with the retained token", async () => {
    const user = userEvent.setup();
    const queue = new SyncQueue(`test-online-sync-${crypto.randomUUID()}`);
    let online = true;
    const token = "workspace-secret-token-that-is-long-enough";
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (!online) throw new TypeError("offline");
      if (input === "/api/workspaces") {
        return Response.json({ token }, { status: 201 });
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    render(<AppShell queue={queue} fetcher={fetcher} />);
    await screen.findByRole("heading", { name: "設定裝置密語" });
    await user.type(screen.getByLabelText("裝置密語"), "teacher-passphrase");
    await user.type(
      screen.getByLabelText("確認裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "設定裝置密語" }));
    await screen.findByRole("button", { name: "建立新的溝通事件" });
    await user.click(screen.getByRole("button", { name: "啟用匿名同步" }));
    await waitFor(() =>
      expect(
        vi
          .mocked(fetcher)
          .mock.calls.filter(([path]) => path === "/api/workspaces"),
      ).toHaveLength(1),
    );
    online = false;
    await queue.enqueue({
      id: crypto.randomUUID(),
      method: "POST",
      path: "/api/events",
      body: {
        eventId: crypto.randomUUID(),
        category: "learning",
        status: "contacted",
        followUpAt: "2026-08-15",
        clientUpdatedAt: "2026-08-01T00:00:00.000Z",
      },
    });
    expect(await queue.size()).toBe(1);
    await user.click(screen.getByRole("button", { name: "停用匿名同步" }));

    online = true;
    const callsBeforeDisabledOnlineEvent = vi.mocked(fetcher).mock.calls.length;
    window.dispatchEvent(new Event("online"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await queue.size()).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(callsBeforeDisabledOnlineEvent);

    await user.click(screen.getByRole("button", { name: "啟用匿名同步" }));
    await waitFor(async () => expect(await queue.size()).toBe(0));
    expect(
      vi
        .mocked(fetcher)
        .mock.calls.filter(([path]) => path === "/api/workspaces"),
    ).toHaveLength(1);
  });

  it("does not send a queued event after anonymous sync is disabled while workspace creation is pending", async () => {
    const user = userEvent.setup();
    const password = "teacher-passphrase";
    const queue = new SyncQueue(`disable-pending-sync-${crypto.randomUUID()}`);
    const token = "workspace-secret-token-that-is-long-enough";
    let resolveWorkspace!: (response: Response) => void;
    const workspaceResponse = new Promise<Response>((resolve) => {
      resolveWorkspace = resolve;
    });
    const workspaceRequest: { signal: AbortSignal | null } = { signal: null };
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (input === "/api/workspaces") {
          workspaceRequest.signal = init?.signal ?? null;
          return workspaceResponse;
        }
        return new Response(null, { status: 204 });
      },
    ) as typeof fetch;
    await saveDevicePasswordVerifier(window.localStorage, password);
    window.localStorage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "local-only");
    await queue.enqueue({
      id: crypto.randomUUID(),
      method: "POST",
      path: "/api/events",
      body: {
        eventId: crypto.randomUUID(),
        category: "learning",
        status: "contacted",
        followUpAt: "2026-08-15",
        clientUpdatedAt: "2026-08-01T00:00:00.000Z",
      },
    });

    render(<AppShell queue={queue} fetcher={fetcher} />);
    await user.type(await screen.findByLabelText("裝置密語"), password);
    await user.click(screen.getByRole("button", { name: "解鎖" }));
    await user.click(
      await screen.findByRole("button", { name: "啟用匿名同步" }),
    );
    await waitFor(() =>
      expect(
        vi
          .mocked(fetcher)
          .mock.calls.filter(([path]) => path === "/api/workspaces"),
      ).toHaveLength(1),
    );

    await user.click(screen.getByRole("button", { name: "停用匿名同步" }));
    expect(workspaceRequest.signal?.aborted).toBe(true);
    resolveWorkspace(Response.json({ token }, { status: 201 }));
    await act(async () => {
      await workspaceResponse;
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(
      vi
        .mocked(fetcher)
        .mock.calls.filter(([path]) => String(path).startsWith("/api/events")),
    ).toHaveLength(0);
    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBeNull();
    expect(await queue.size()).toBe(1);
  });

  it("preserves rapid cross-field edits in the latest autosave snapshot", async () => {
    const autosave = vi.fn(async (item: ReturnType<typeof createEmptyCase>) => {
      void item;
    });

    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={autosave}
        onComplete={() => undefined}
      />,
    );
    const studentName = screen.getByLabelText("學生姓名");
    const observableFacts = screen.getByLabelText("可觀察事實");
    const inputValueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    const textareaValueSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    act(() => {
      inputValueSetter?.call(studentName, "王小明");
      studentName.dispatchEvent(new Event("input", { bubbles: true }));
      textareaValueSetter?.call(observableFacts, "連續兩天未交作業");
      observableFacts.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(screen.getByLabelText("學生姓名")).toHaveValue("王小明");
    expect(screen.getByLabelText("可觀察事實")).toHaveValue("連續兩天未交作業");
    await waitFor(() => {
      expect(autosave.mock.calls.at(-1)?.[0]).toMatchObject({
        studentName: "王小明",
        observableFacts: "連續兩天未交作業",
      });
    });
  });

  it("does not complete a case after a lock unmounts its pending encrypted write", async () => {
    const user = userEvent.setup();
    let deferNextWrite = false;
    let resolveWrite!: () => void;
    const pendingWrite = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });
    const onAutosave = vi.fn(async () => {
      if (deferNextWrite) await pendingWrite;
    });
    const onComplete = vi.fn();
    const initialItem = {
      ...createEmptyCase(crypto.randomUUID(), "2026-08-01T00:00:00.000Z"),
      observableFacts: "學生連續兩天未交作業",
      channel: "line" as const,
      communicationGoal: "collaborate" as const,
      category: "learning" as const,
      desiredAction: "一起安排補交時間",
      parentResponse: "家長願意協助",
      agreement: "本週完成",
      nextAction: "下週再確認",
      followUpAt: "2026-08-15",
      status: "contacted" as const,
    };
    const view = render(
      <CaseFlow
        password="teacher-passphrase"
        initialItem={initialItem}
        onAutosave={onAutosave}
        onComplete={onComplete}
      />,
    );

    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await user.click(screen.getByLabelText("我已確認匿名內容"));
    await user.click(screen.getByRole("button", { name: "產生溝通草稿" }));
    await user.click(screen.getByRole("button", { name: "協作版" }));
    await waitFor(() =>
      expect(screen.getByText("已安全儲存在這台裝置")).toBeVisible(),
    );
    await user.click(screen.getByRole("button", { name: "已聯絡，記錄結果" }));
    deferNextWrite = true;
    await user.click(screen.getByRole("button", { name: "完成本次紀錄" }));
    view.unmount();

    await act(async () => {
      resolveWrite();
      await pendingWrite;
      await Promise.resolve();
    });

    expect(onComplete).not.toHaveBeenCalled();
  });

  it("announces autosave failure instead of losing it silently", async () => {
    const user = userEvent.setup();

    render(
      <CaseFlow
        password="teacher-passphrase"
        onAutosave={async () => {
          throw new Error("storage unavailable");
        }}
        onComplete={() => undefined}
      />,
    );
    await user.type(screen.getByLabelText("學生姓名"), "王");

    expect(await screen.findByRole("alert")).toHaveTextContent("儲存失敗");
  });

  it("announces local case load failure without presenting a false empty state", async () => {
    const password = "teacher-passphrase";
    const user = userEvent.setup();
    const vault = new LocalVault(`test-load-failure-${crypto.randomUUID()}`, {
      encryptJson: async () => ({
        version: 1,
        salt: "salt",
        iv: "iv",
        ciphertext: "ciphertext",
      }),
      decryptJson: async <T,>(): Promise<T> => {
        throw new Error("corrupt local data");
      },
    });
    const item = createEmptyCase("case-corrupt", new Date(0).toISOString());
    await saveDevicePasswordVerifier(window.localStorage, password);
    await vault.save(item, password);

    render(<AppShell vault={vault} />);
    await user.type(
      await screen.findByLabelText("裝置密語"),
      "teacher-passphrase",
    );
    await user.click(screen.getByRole("button", { name: "解鎖" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "無法讀取這台裝置上的案件",
    );
    expect(screen.queryByText("目前沒有到期事件。")).not.toBeInTheDocument();
  });
});

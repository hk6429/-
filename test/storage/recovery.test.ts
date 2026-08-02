import { describe, expect, it } from "vitest";

import { createEmptyCase } from "@/lib/domain/case";
import {
  createDevicePasswordVerifier,
  DEVICE_PASSWORD_STORAGE_KEY,
  saveDevicePasswordVerifier,
  verifyDevicePassword,
} from "@/lib/security/device-password";
import {
  PENDING_RECOVERY_STORAGE_KEY,
  recoverEncryptedCases,
  resumeEncryptedCaseRecovery,
} from "@/lib/storage/recovery";
import { LocalVault } from "@/lib/storage/vault";

class FailNextVerifierWriteStorage implements Storage {
  private readonly values = new Map<string, string>();
  failNextVerifierWrite = false;

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
    if (
      key === DEVICE_PASSWORD_STORAGE_KEY &&
      this.failNextVerifierWrite
    ) {
      this.failNextVerifierWrite = false;
      throw new Error("forced verifier failure");
    }
  }
}

describe("encrypted recovery transaction", () => {
  it("finalizes a staged recovery after the browser stops between cases and verifier commits", async () => {
    const storage = new FailNextVerifierWriteStorage();
    const name = `recovery-resume-${crypto.randomUUID()}`;
    const oldPassword = "清晨橘子 河流月光 夜車玻璃";
    const newPassword = "森林微風 星光河岸 安靜書桌";
    const originalVault = new LocalVault(name);
    await originalVault.save(
      createEmptyCase("old-case", new Date(0).toISOString()),
      oldPassword,
    );
    await saveDevicePasswordVerifier(storage, oldPassword);
    const replacement = createEmptyCase(
      "replacement",
      new Date(1).toISOString(),
    );
    replacement.observableFacts = "復原後仍是加密內容";
    const operationId = crypto.randomUUID();
    const pendingVerifier = await createDevicePasswordVerifier(newPassword);
    storage.setItem(
      PENDING_RECOVERY_STORAGE_KEY,
      JSON.stringify({ version: 1, operationId, pendingVerifier }),
    );
    await originalVault.stageRecovery(
      [replacement],
      newPassword,
      { operationId, pendingVerifier },
    );
    expect(storage.getItem(PENDING_RECOVERY_STORAGE_KEY)).not.toContain(
      newPassword,
    );
    expect(JSON.stringify(await originalVault.readRecoveryMarker())).not.toContain(
      newPassword,
    );

    const reopenedVault = new LocalVault(name);
    await resumeEncryptedCaseRecovery({
      vault: reopenedVault,
      storage,
    });

    await expect(verifyDevicePassword(storage, newPassword)).resolves.toBe(true);
    await expect(reopenedVault.list(newPassword)).resolves.toMatchObject([
      { localId: "replacement", observableFacts: "復原後仍是加密內容" },
    ]);
    expect(await reopenedVault.readAllRaw()).not.toContain("復原後仍是加密內容");
    expect(storage.getItem(PENDING_RECOVERY_STORAGE_KEY)).toBeNull();
    await expect(reopenedVault.readRecoveryMarker()).resolves.toBeNull();
  });

  it("discards a pending verifier journal when the case transaction never committed", async () => {
    const storage = new FailNextVerifierWriteStorage();
    const name = `recovery-before-idb-${crypto.randomUUID()}`;
    const oldPassword = "清晨橘子 河流月光 夜車玻璃";
    const newPassword = "森林微風 星光河岸 安靜書桌";
    const vault = new LocalVault(name);
    const original = createEmptyCase("old-case", new Date(0).toISOString());
    original.observableFacts = "交易前原資料";
    await vault.save(original, oldPassword);
    await saveDevicePasswordVerifier(storage, oldPassword);
    const operationId = crypto.randomUUID();
    const pendingVerifier = await createDevicePasswordVerifier(newPassword);
    storage.setItem(
      PENDING_RECOVERY_STORAGE_KEY,
      JSON.stringify({ version: 1, operationId, pendingVerifier }),
    );

    await resumeEncryptedCaseRecovery({ vault: new LocalVault(name), storage });

    await expect(verifyDevicePassword(storage, oldPassword)).resolves.toBe(true);
    await expect(vault.list(oldPassword)).resolves.toMatchObject([
      { localId: "old-case", observableFacts: "交易前原資料" },
    ]);
    expect(storage.getItem(PENDING_RECOVERY_STORAGE_KEY)).toBeNull();
  });

  it("finalizes an empty staged recovery without reviving old cases", async () => {
    const storage = new FailNextVerifierWriteStorage();
    const name = `recovery-empty-${crypto.randomUUID()}`;
    const oldPassword = "清晨橘子 河流月光 夜車玻璃";
    const newPassword = "森林微風 星光河岸 安靜書桌";
    const vault = new LocalVault(name);
    await vault.save(
      createEmptyCase("old-case", new Date(0).toISOString()),
      oldPassword,
    );
    await saveDevicePasswordVerifier(storage, oldPassword);
    const operationId = crypto.randomUUID();
    const pendingVerifier = await createDevicePasswordVerifier(newPassword);
    storage.setItem(
      PENDING_RECOVERY_STORAGE_KEY,
      JSON.stringify({ version: 1, operationId, pendingVerifier }),
    );
    await vault.stageRecovery(
      [],
      newPassword,
      { operationId, pendingVerifier },
    );

    await resumeEncryptedCaseRecovery({
      vault: new LocalVault(name),
      storage,
    });

    await expect(verifyDevicePassword(storage, newPassword)).resolves.toBe(true);
    await expect(vault.list(newPassword)).resolves.toEqual([]);
    expect(storage.getItem(PENDING_RECOVERY_STORAGE_KEY)).toBeNull();
  });

  it("restores the original ciphertext and verifier when verifier persistence fails", async () => {
    const storage = new FailNextVerifierWriteStorage();
    const vault = new LocalVault(`recovery-rollback-${crypto.randomUUID()}`);
    const oldPassword = "清晨橘子 河流月光 夜車玻璃";
    const newPassword = "森林微風 星光河岸 安靜書桌";
    const old = createEmptyCase("old-case", new Date(0).toISOString());
    old.observableFacts = "原有案件仍須保留";
    await vault.save(old, oldPassword);
    await saveDevicePasswordVerifier(storage, oldPassword);
    const rawBefore = await vault.readAllRaw();
    const verifierBefore = storage.getItem(DEVICE_PASSWORD_STORAGE_KEY);
    const replacement = createEmptyCase(
      "replacement",
      new Date(1).toISOString(),
    );
    storage.failNextVerifierWrite = true;

    await expect(
      recoverEncryptedCases({
        vault,
        storage,
        cases: [replacement],
        newPassword,
        isActive: () => true,
      }),
    ).rejects.toThrow("forced verifier failure");

    expect(await vault.readAllRaw()).toBe(rawBefore);
    expect(storage.getItem(DEVICE_PASSWORD_STORAGE_KEY)).toBe(verifierBefore);
    await expect(verifyDevicePassword(storage, oldPassword)).resolves.toBe(true);
    await expect(vault.list(oldPassword)).resolves.toMatchObject([
      { localId: "old-case", observableFacts: "原有案件仍須保留" },
    ]);
  });
});

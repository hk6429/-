import type { LocalCase } from "@/lib/domain/case";
import {
  createDevicePasswordVerifier,
  DEVICE_PASSWORD_STORAGE_KEY,
} from "@/lib/security/device-password";
import type { LocalVault } from "@/lib/storage/vault";

export const PENDING_RECOVERY_STORAGE_KEY =
  "parent-teacher-navigator.pending-recovery.v1";

type PendingRecoveryJournal = {
  version: 1;
  operationId: string;
  pendingVerifier: string;
};

function removePendingJournal(storage: Storage): void {
  try {
    storage.removeItem(PENDING_RECOVERY_STORAGE_KEY);
  } catch {
    // A remaining encrypted journal is safe and can be retried.
  }
}

export async function resumeEncryptedCaseRecovery({
  vault,
  storage,
}: {
  vault: LocalVault;
  storage: Storage;
}): Promise<void> {
  const marker = await vault.readRecoveryMarker();
  if (!marker) {
    removePendingJournal(storage);
    return;
  }
  storage.setItem(DEVICE_PASSWORD_STORAGE_KEY, marker.pendingVerifier);
  await vault.finalizeRecovery(marker.operationId);
  removePendingJournal(storage);
}

export async function recoverEncryptedCases({
  vault,
  storage,
  cases,
  newPassword,
  isActive,
}: {
  vault: LocalVault;
  storage: Storage;
  cases: LocalCase[];
  newPassword: string;
  isActive: () => boolean;
}): Promise<void> {
  const originalVerifier = storage.getItem(DEVICE_PASSWORD_STORAGE_KEY);
  const operationId = crypto.randomUUID();
  const pendingVerifier = await createDevicePasswordVerifier(newPassword);
  const journal = {
    version: 1,
    operationId,
    pendingVerifier,
  } satisfies PendingRecoveryJournal;
  storage.setItem(PENDING_RECOVERY_STORAGE_KEY, JSON.stringify(journal));
  let staged = false;
  try {
    await vault.stageRecovery(
      cases,
      newPassword,
      { operationId, pendingVerifier },
      isActive,
    );
    staged = true;
    if (!isActive()) throw new Error("復原作業已中止");
    storage.setItem(DEVICE_PASSWORD_STORAGE_KEY, pendingVerifier);
    if (!isActive()) throw new Error("復原作業已中止");
    await vault.finalizeRecovery(operationId);
    removePendingJournal(storage);
  } catch (error) {
    if (staged) {
      await vault.rollbackRecovery(operationId);
    }
    try {
      if (originalVerifier === null) {
        storage.removeItem(DEVICE_PASSWORD_STORAGE_KEY);
      } else {
        storage.setItem(DEVICE_PASSWORD_STORAGE_KEY, originalVerifier);
      }
    } catch {
      // Preserve the original recovery failure; storage may be unavailable.
    }
    removePendingJournal(storage);
    throw error;
  }
}

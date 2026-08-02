import {
  decryptJson,
  encryptJson,
  type EncryptedEnvelope,
} from "@/lib/security/crypto";
import {
  assertAcceptableDevicePassword,
  normalizePassword,
} from "@/lib/security/password";

export const DEVICE_PASSWORD_STORAGE_KEY =
  "parent-teacher-navigator.device-password.v1";
export const DEVICE_UNLOCK_FAILURE_STORAGE_KEY =
  "parent-teacher-navigator.unlock-failures.v1";

type UnlockFailureState = {
  failures: number;
  waitUntil: number;
};

const verifierSentinel = {
  product: "parent-teacher-navigator",
  kind: "local-device-verifier",
  version: 1,
} as const;

function readUnlockFailureState(storage: Storage): UnlockFailureState {
  try {
    const parsed = JSON.parse(
      storage.getItem(DEVICE_UNLOCK_FAILURE_STORAGE_KEY) ?? "null",
    ) as Partial<UnlockFailureState> | null;
    const failures = parsed?.failures;
    const waitUntil = parsed?.waitUntil;
    if (
      !Number.isInteger(failures) ||
      failures === undefined ||
      failures < 1 ||
      !Number.isFinite(waitUntil) ||
      waitUntil === undefined ||
      waitUntil < 0
    ) {
      return { failures: 0, waitUntil: 0 };
    }
    return {
      failures: Math.min(failures, 20),
      waitUntil,
    };
  } catch {
    return { failures: 0, waitUntil: 0 };
  }
}

export function getUnlockWaitUntil(
  storage: Storage,
  now = Date.now(),
): number {
  const state = readUnlockFailureState(storage);
  return state.waitUntil > now ? state.waitUntil : 0;
}

export function recordFailedUnlock(
  storage: Storage,
  now = Date.now(),
): number {
  const failures = Math.min(readUnlockFailureState(storage).failures + 1, 20);
  const delay = Math.min(1_000 * 2 ** (failures - 1), 30_000);
  const waitUntil = now + delay;
  try {
    storage.setItem(
      DEVICE_UNLOCK_FAILURE_STORAGE_KEY,
      JSON.stringify({ failures, waitUntil } satisfies UnlockFailureState),
    );
  } catch {
    // The active render can still enforce the returned delay.
  }
  return waitUntil;
}

export function clearUnlockFailures(storage: Storage): void {
  try {
    storage.removeItem(DEVICE_UNLOCK_FAILURE_STORAGE_KEY);
  } catch {
    // A successful unlock must not be turned into an error by storage cleanup.
  }
}

export function hasDevicePasswordVerifier(storage: Storage): boolean {
  try {
    return storage.getItem(DEVICE_PASSWORD_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export async function saveDevicePasswordVerifier(
  storage: Storage,
  password: string,
): Promise<void> {
  storage.setItem(
    DEVICE_PASSWORD_STORAGE_KEY,
    await createDevicePasswordVerifier(password),
  );
}

export async function createDevicePasswordVerifier(
  password: string,
): Promise<string> {
  const acceptedPassword = assertAcceptableDevicePassword(
    password,
    "請設定至少 12 個非空白字元，且不含常見弱片段的裝置密語",
  );
  const envelope = await encryptJson(verifierSentinel, acceptedPassword);

  return JSON.stringify(envelope);
}

export async function verifyDevicePassword(
  storage: Storage,
  password: string,
): Promise<boolean> {
  try {
    const acceptedPassword = normalizePassword(password);
    if (acceptedPassword.length === 0) {
      return false;
    }
    const source = storage.getItem(DEVICE_PASSWORD_STORAGE_KEY);

    if (source === null) {
      return false;
    }

    const envelope = JSON.parse(source) as EncryptedEnvelope;
    const decrypted = await decryptJson<unknown>(envelope, acceptedPassword);

    return (
      typeof decrypted === "object" &&
      decrypted !== null &&
      Object.keys(decrypted).length === 3 &&
      "product" in decrypted &&
      decrypted.product === verifierSentinel.product &&
      "kind" in decrypted &&
      decrypted.kind === verifierSentinel.kind &&
      "version" in decrypted &&
      decrypted.version === verifierSentinel.version
    );
  } catch {
    return false;
  }
}

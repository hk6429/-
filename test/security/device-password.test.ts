import { beforeEach, describe, expect, it } from "vitest";

import {
  DEVICE_PASSWORD_STORAGE_KEY,
  clearUnlockFailures,
  getUnlockWaitUntil,
  hasDevicePasswordVerifier,
  recordFailedUnlock,
  saveDevicePasswordVerifier,
  verifyDevicePassword,
} from "@/lib/security/device-password";
import { installTestLocalStorage } from "../support/local-storage";

describe("local device password verifier", () => {
  beforeEach(() => {
    installTestLocalStorage().clear();
  });

  it("stores an encrypted non-PII sentinel without retaining the password", async () => {
    const password = " teacher-passphrase ";

    expect(hasDevicePasswordVerifier(window.localStorage)).toBe(false);
    await saveDevicePasswordVerifier(window.localStorage, password);

    const stored = window.localStorage.getItem(DEVICE_PASSWORD_STORAGE_KEY);
    expect(stored).not.toBeNull();
    expect(stored).not.toContain(password);
    expect(stored).not.toContain("device-password-verifier");
    expect(hasDevicePasswordVerifier(window.localStorage)).toBe(true);
    await expect(
      verifyDevicePassword(window.localStorage, password),
    ).resolves.toBe(true);
    await expect(
      verifyDevicePassword(window.localStorage, password.trim()),
    ).resolves.toBe(true);
  });

  it.each(["not-json", "{}", "null"])(
    "returns false for malformed stored data",
    async (stored) => {
      window.localStorage.setItem(DEVICE_PASSWORD_STORAGE_KEY, stored);

      await expect(
        verifyDevicePassword(window.localStorage, "teacher-passphrase"),
      ).resolves.toBe(false);
    },
  );

  it("returns false for an incorrect password", async () => {
    await saveDevicePasswordVerifier(
      window.localStorage,
      "teacher-passphrase",
    );

    await expect(
      verifyDevicePassword(window.localStorage, "incorrect-password"),
    ).resolves.toBe(false);
  });

  it("progressively delays failed unlocks without storing password candidates", () => {
    const storage = window.localStorage;
    const firstWaitUntil = recordFailedUnlock(storage, 1_000);
    const secondWaitUntil = recordFailedUnlock(storage, firstWaitUntil);

    expect(firstWaitUntil).toBe(2_000);
    expect(secondWaitUntil).toBe(4_000);
    expect(getUnlockWaitUntil(storage, 3_000)).toBe(4_000);

    clearUnlockFailures(storage);
    expect(getUnlockWaitUntil(storage, 3_000)).toBe(0);
  });
});

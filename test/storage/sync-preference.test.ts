import { describe, expect, it } from "vitest";

import {
  SYNC_PREFERENCE_STORAGE_KEY,
  readSyncPreference,
} from "@/lib/storage/sync-preference";
import { encryptJson } from "@/lib/security/crypto";
import { WORKSPACE_STORAGE_KEY } from "@/lib/storage/workspace-client";
import { installTestLocalStorage } from "../support/local-storage";

describe("anonymous sync preference", () => {
  it("keeps a new browser undecided without silently recording consent", () => {
    const storage = installTestLocalStorage();

    expect(readSyncPreference(storage)).toBe("undecided");
    expect(storage.getItem(SYNC_PREFERENCE_STORAGE_KEY)).toBeNull();
  });

  it("migrates a legacy encrypted workspace token to enabled", async () => {
    const storage = installTestLocalStorage();
    storage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(
        await encryptJson(
          "workspace-secret-token-that-is-long-enough",
          "teacher-passphrase",
        ),
      ),
    );

    expect(readSyncPreference(storage)).toBe("enabled");
    expect(storage.getItem(SYNC_PREFERENCE_STORAGE_KEY)).toBe("enabled");
  });

  it("keeps an explicit local-only choice even when a token is retained", async () => {
    const storage = installTestLocalStorage();
    storage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "local-only");
    storage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(
        await encryptJson(
          "workspace-secret-token-that-is-long-enough",
          "teacher-passphrase",
        ),
      ),
    );

    expect(readSyncPreference(storage)).toBe("local-only");
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).not.toBeNull();
  });
});

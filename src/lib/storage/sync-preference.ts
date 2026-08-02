import { hasEncryptedWorkspaceToken } from "./workspace-client";

export const SYNC_PREFERENCE_STORAGE_KEY =
  "parent-teacher-navigator.anonymous-sync-preference.v1";

export type SyncPreference = "undecided" | "local-only" | "enabled";

export function readSyncPreference(storage: Storage): SyncPreference {
  try {
    const stored = storage.getItem(SYNC_PREFERENCE_STORAGE_KEY);
    if (stored === "local-only" || stored === "enabled") {
      return stored;
    }
    if (hasEncryptedWorkspaceToken(storage)) {
      storage.setItem(SYNC_PREFERENCE_STORAGE_KEY, "enabled");
      return "enabled";
    }
    return "undecided";
  } catch {
    return "undecided";
  }
}

export function saveSyncPreference(
  storage: Storage,
  preference: Exclude<SyncPreference, "undecided">,
): void {
  storage.setItem(SYNC_PREFERENCE_STORAGE_KEY, preference);
}

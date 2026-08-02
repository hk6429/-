"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  sortDueCases,
  type CaseStatus,
  type LocalCase,
} from "@/lib/domain/case";
import {
  clearUnlockFailures,
  DEVICE_PASSWORD_STORAGE_KEY,
  DEVICE_UNLOCK_FAILURE_STORAGE_KEY,
  getUnlockWaitUntil,
  hasDevicePasswordVerifier,
  recordFailedUnlock,
  saveDevicePasswordVerifier,
  verifyDevicePassword,
} from "@/lib/security/device-password";
import { normalizePassword } from "@/lib/security/password";
import {
  backupFilename,
  exportEncryptedCaseBackup,
} from "@/lib/storage/backup";
import { SyncQueue } from "@/lib/storage/sync-queue";
import {
  readSyncPreference,
  saveSyncPreference,
  SYNC_PREFERENCE_STORAGE_KEY,
  type SyncPreference,
} from "@/lib/storage/sync-preference";
import { LocalVault } from "@/lib/storage/vault";
import {
  PENDING_RECOVERY_STORAGE_KEY,
  recoverEncryptedCases,
  resumeEncryptedCaseRecovery,
} from "@/lib/storage/recovery";
import {
  hasEncryptedWorkspaceToken,
  WORKSPACE_STORAGE_KEY,
  WorkspaceClient,
} from "@/lib/storage/workspace-client";
import { CaseFlow } from "./case-flow";
import { BackupImportForm } from "./backup-manager";
import { DeviceLock } from "./device-lock";
import { HomeScreen } from "./home-screen";

type LockMode = "loading" | "setup" | "unlock";
type CloudStatus = Exclude<CaseStatus, "draft" | "ready">;
const IDLE_LOCK_MS = 15 * 60 * 1_000;

function downloadBackup(source: string): void {
  const url = URL.createObjectURL(
    new Blob([source], { type: "application/json" }),
  );
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = backupFilename();
    anchor.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

function subscribeToDevicePassword(): () => void {
  return () => undefined;
}

function getClientLockMode(): LockMode {
  return hasDevicePasswordVerifier(window.localStorage) ? "unlock" : "setup";
}

function getServerLockMode(): LockMode {
  return "loading";
}

function isCloudStatus(status: CaseStatus): status is CloudStatus {
  return status !== "draft" && status !== "ready";
}

async function deleteProductCaches(): Promise<void> {
  if (typeof caches === "undefined") return;
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith("ptn-"))
      .map(async (name) => {
        if (!(await caches.delete(name))) {
          throw new Error(`無法刪除快取 ${name}`);
        }
      }),
  );
}

export function AppShell({
  vault: providedVault,
  queue: providedQueue,
  workspaceClient: providedWorkspaceClient,
  fetcher = fetch,
}: {
  vault?: LocalVault;
  queue?: SyncQueue;
  workspaceClient?: WorkspaceClient;
  fetcher?: typeof fetch;
} = {}) {
  const vault = useMemo(
    () =>
      providedVault ??
      (typeof indexedDB === "undefined" ? null : new LocalVault()),
    [providedVault],
  );
  const queue = useMemo(
    () =>
      providedQueue ??
      (typeof indexedDB === "undefined" ? null : new SyncQueue()),
    [providedQueue],
  );
  const workspaceClient = useMemo(
    () =>
      providedWorkspaceClient ??
      (typeof window === "undefined"
        ? null
        : new WorkspaceClient(window.localStorage, fetcher)),
    [fetcher, providedWorkspaceClient],
  );
  const mode = useSyncExternalStore(
    subscribeToDevicePassword,
    getClientLockMode,
    getServerLockMode,
  );
  const [password, setPassword] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [selectedCase, setSelectedCase] = useState<LocalCase | null>(null);
  const [cases, setCases] = useState<LocalCase[]>([]);
  const [casesLoading, setCasesLoading] = useState(false);
  const [casesError, setCasesError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unlockBlockedUntil, setUnlockBlockedUntil] = useState(() =>
    typeof window === "undefined"
      ? 0
      : getUnlockWaitUntil(window.localStorage, Date.now()),
  );
  const [syncStatus, setSyncStatus] = useState("匿名同步尚未啟動");
  const [syncPreference, setSyncPreference] = useState<SyncPreference>(() =>
    typeof window === "undefined"
      ? "undecided"
      : readSyncPreference(window.localStorage),
  );
  const [permanentFailures, setPermanentFailures] = useState(0);
  const initialSessionController = useMemo(() => new AbortController(), []);
  const sessionGenerationRef = useRef(0);
  const sessionAbortControllerRef = useRef<AbortController | null>(
    initialSessionController,
  );
  const syncPreferenceRef = useRef(syncPreference);
  const syncGenerationRef = useRef(0);
  const syncAbortControllerRef = useRef<AbortController | null>(null);
  const [sessionSignal, setSessionSignal] = useState<AbortSignal | undefined>(
    initialSessionController.signal,
  );
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!vault) {
      queueMicrotask(() => {
        if (active) setRecoveryReady(true);
      });
      return () => {
        active = false;
      };
    }
    void resumeEncryptedCaseRecovery({
      vault,
      storage: window.localStorage,
    })
      .then(() => {
        if (active) setRecoveryReady(true);
      })
      .catch(() => {
        if (active) {
          setRecoveryError("無法完成先前的加密備份復原，請重新載入後再試。");
        }
      });
    return () => {
      active = false;
    };
  }, [vault]);

  const lockSession = useCallback((): void => {
    sessionGenerationRef.current += 1;
    sessionAbortControllerRef.current?.abort();
    sessionAbortControllerRef.current = null;
    syncGenerationRef.current += 1;
    syncAbortControllerRef.current?.abort();
    syncAbortControllerRef.current = null;
    setSessionSignal(undefined);
    setPassword(null);
    setCases([]);
    setSelectedCase(null);
    setCreating(false);
    setCasesLoading(false);
    setCasesError(null);
    setError(null);
    setUnlockBlockedUntil(0);
    setSyncStatus("匿名同步尚未啟動");
    setPermanentFailures(0);
  }, []);

  useEffect(() => {
    const lockWhenHidden = () => {
      if (document.hidden) lockSession();
    };

    window.addEventListener("pagehide", lockSession);
    document.addEventListener("visibilitychange", lockWhenHidden);
    return () => {
      window.removeEventListener("pagehide", lockSession);
      document.removeEventListener("visibilitychange", lockWhenHidden);
    };
  }, [lockSession]);

  useEffect(() => {
    if (!password) return;

    let idleTimer = window.setTimeout(lockSession, IDLE_LOCK_MS);
    const resetIdleTimer = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(lockSession, IDLE_LOCK_MS);
    };

    window.addEventListener("pointerdown", resetIdleTimer);
    window.addEventListener("keydown", resetIdleTimer);
    window.addEventListener("touchstart", resetIdleTimer);
    return () => {
      window.clearTimeout(idleTimer);
      window.removeEventListener("pointerdown", resetIdleTimer);
      window.removeEventListener("keydown", resetIdleTimer);
      window.removeEventListener("touchstart", resetIdleTimer);
    };
  }, [lockSession, password]);

  const refreshCases = useCallback(async (): Promise<boolean> => {
    if (!vault || !password) return false;
    const generation = sessionGenerationRef.current;
    setCasesLoading(true);
    setCasesError(null);
    try {
      const storedCases = await vault.list(password);
      if (sessionGenerationRef.current !== generation) return false;
      setCases(storedCases);
      return true;
    } catch {
      if (sessionGenerationRef.current !== generation) return false;
      setCasesError(
        "無法讀取這台裝置上的案件，資料仍保留，請確認密碼或稍後再試。",
      );
      return false;
    } finally {
      if (sessionGenerationRef.current === generation) {
        setCasesLoading(false);
      }
    }
  }, [password, vault]);

  const flushQueue = useCallback(
    async (activePassword: string): Promise<void> => {
      if (
        syncPreferenceRef.current !== "enabled" ||
        !queue ||
        !workspaceClient
      ) {
        return;
      }
      const generation = sessionGenerationRef.current;
      const syncGeneration = syncGenerationRef.current;
      const controller =
        syncAbortControllerRef.current ?? new AbortController();
      syncAbortControllerRef.current = controller;
      const signal = controller.signal;
      const isCurrentSession = () =>
        sessionGenerationRef.current === generation &&
        syncGenerationRef.current === syncGeneration &&
        syncPreferenceRef.current === "enabled" &&
        !signal.aborted;
      try {
        const token = await workspaceClient.ensureToken(activePassword, signal);
        if (!isCurrentSession()) return;
        setSyncStatus("正在同步匿名追蹤資料…");
        await queue.flush(fetcher, Date.now(), token, {
          signal,
          isSessionActive: isCurrentSession,
        });
        if (!isCurrentSession()) return;
        const failed = await queue.deadLetterCount();
        if (!isCurrentSession()) return;
        setPermanentFailures(failed);
        const pending = await queue.size();
        if (!isCurrentSession()) return;
        setSyncStatus(
          pending > 0
            ? "目前離線，匿名追蹤資料已保留待同步"
            : "匿名追蹤資料已同步",
        );
      } catch {
        if (isCurrentSession()) {
          setSyncStatus("同步暫時不可用，本機資料不受影響");
        }
      }
    },
    [fetcher, queue, workspaceClient],
  );

  useEffect(() => {
    if (!password || syncPreference !== "enabled") return;
    let active = true;
    queueMicrotask(() => {
      if (active) void flushQueue(password);
    });
    const online = () => {
      void flushQueue(password);
    };
    window.addEventListener("online", online);
    return () => {
      active = false;
      window.removeEventListener("online", online);
    };
  }, [flushQueue, password, syncPreference]);

  async function openSession(activePassword: string): Promise<void> {
    const generation = sessionGenerationRef.current + 1;
    sessionGenerationRef.current = generation;
    sessionAbortControllerRef.current?.abort();
    const sessionController = new AbortController();
    sessionAbortControllerRef.current = sessionController;
    setSessionSignal(sessionController.signal);
    if (vault) {
      setCasesLoading(true);
      setCasesError(null);
      try {
        const storedCases = await vault.list(activePassword);
        if (
          sessionGenerationRef.current !== generation ||
          sessionController.signal.aborted
        )
          return;
        setCases(storedCases);
      } catch {
        if (
          sessionGenerationRef.current !== generation ||
          sessionController.signal.aborted
        )
          return;
        setCasesError(
          "無法讀取這台裝置上的案件，資料仍保留，請確認密碼或稍後再試。",
        );
      } finally {
        if (
          sessionGenerationRef.current === generation &&
          !sessionController.signal.aborted
        ) {
          setCasesLoading(false);
        }
      }
    }
    if (
      sessionGenerationRef.current === generation &&
      !sessionController.signal.aborted
    ) {
      setPassword(activePassword);
    }
  }

  function handleSyncPreferenceChange(
    nextPreference: Exclude<SyncPreference, "undecided">,
  ): void {
    syncPreferenceRef.current = nextPreference;
    syncGenerationRef.current += 1;
    syncAbortControllerRef.current?.abort();
    syncAbortControllerRef.current =
      nextPreference === "enabled" ? new AbortController() : null;
    saveSyncPreference(window.localStorage, nextPreference);
    setSyncPreference(nextPreference);
    setPermanentFailures(0);
    setSyncStatus(
      nextPreference === "enabled"
        ? "匿名同步已啟用"
        : "本機模式：匿名同步已停用",
    );
  }

  async function handlePasswordSubmit(candidate: string): Promise<void> {
    const normalizedPassword = normalizePassword(candidate);
    const submissionGeneration = sessionGenerationRef.current;
    const canFinishSubmission = () =>
      sessionGenerationRef.current === submissionGeneration && !document.hidden;
    setError(null);
    if (mode === "setup") {
      try {
        await saveDevicePasswordVerifier(
          window.localStorage,
          normalizedPassword,
        );
        if (!canFinishSubmission()) return;
        await openSession(normalizedPassword);
      } catch {
        setError("無法設定裝置密語，請稍後再試。");
      }
      return;
    }
    if (mode === "unlock") {
      const now = Date.now();
      const storedWaitUntil = getUnlockWaitUntil(window.localStorage, now);
      if (storedWaitUntil > now) {
        setUnlockBlockedUntil(storedWaitUntil);
        setError("裝置密語不正確。");
        return;
      }
      if (await verifyDevicePassword(window.localStorage, normalizedPassword)) {
        if (!canFinishSubmission()) return;
        clearUnlockFailures(window.localStorage);
        setUnlockBlockedUntil(0);
        await openSession(normalizedPassword);
        return;
      }
      setUnlockBlockedUntil(recordFailedUnlock(window.localStorage, now));
    }
    setError("裝置密語不正確。");
  }

  async function completeCase(completed: LocalCase): Promise<void> {
    if (!vault || !queue || !password) return;
    const generation = sessionGenerationRef.current;
    const isCurrentSession = () => sessionGenerationRef.current === generation;
    const wasSynced = completed.cloudEventId !== null;
    const cloudReady =
      syncPreference === "enabled"
        ? {
            ...completed,
            cloudEventId: completed.cloudEventId ?? completed.localId,
          }
        : completed;
    await vault.save(cloudReady, password);
    if (!isCurrentSession()) return;

    if (syncPreference === "enabled") {
      try {
        if (cloudReady.category && isCloudStatus(cloudReady.status)) {
          if (!wasSynced) {
            await queue.enqueue({
              id: crypto.randomUUID(),
              method: "POST",
              path: "/api/events",
              body: {
                eventId: cloudReady.localId,
                category: cloudReady.category,
                status: "contacted",
                followUpAt: cloudReady.followUpAt,
                clientUpdatedAt: cloudReady.createdAt,
              },
            });
            if (!isCurrentSession()) return;
          }
          if (wasSynced || cloudReady.status !== "contacted") {
            const postTime = Date.parse(cloudReady.createdAt);
            const updateTime = Date.parse(cloudReady.updatedAt);
            const clientUpdatedAt = new Date(
              Math.max(updateTime, postTime + 1),
            ).toISOString();
            await queue.enqueue({
              id: crypto.randomUUID(),
              method: "PATCH",
              path: `/api/events/${cloudReady.localId}`,
              body: {
                status: cloudReady.status,
                followUpAt: cloudReady.followUpAt,
                clientUpdatedAt,
              },
            });
            if (!isCurrentSession()) return;
          }
        }
      } catch {
        if (isCurrentSession()) {
          setSyncStatus("匿名同步排程失敗，本機資料已安全保存");
        }
      }
    }

    if (!isCurrentSession()) return;
    setCases((current) =>
      sortDueCases([
        ...current.filter(({ localId }) => localId !== cloudReady.localId),
        cloudReady,
      ]),
    );
    setSelectedCase(null);
    setCreating(false);
    void refreshCases();
    if (syncPreference === "enabled") {
      void flushQueue(password);
    }
  }

  async function exportBackup(
    currentPassword: string,
    backupPassword: string,
  ): Promise<void> {
    if (!vault || !password) {
      throw new Error("裝置密語不正確");
    }
    const generation = sessionGenerationRef.current;
    const signal = sessionAbortControllerRef.current?.signal;
    const isActive = () =>
      sessionGenerationRef.current === generation &&
      !signal?.aborted &&
      !document.hidden;
    const verified = await verifyDevicePassword(
      window.localStorage,
      currentPassword,
    );
    if (!isActive()) return;
    if (!verified) throw new Error("裝置密語不正確");
    const storedCases = await vault.list(password);
    if (!isActive()) return;
    const source = await exportEncryptedCaseBackup(storedCases, backupPassword);
    if (!isActive()) return;
    downloadBackup(source);
  }

  async function importBackup(
    importedCases: LocalCase[],
    currentPassword: string,
  ): Promise<void> {
    if (!vault || !password) {
      throw new Error("裝置密語不正確");
    }
    const generation = sessionGenerationRef.current;
    const signal = sessionAbortControllerRef.current?.signal;
    const isActive = () =>
      sessionGenerationRef.current === generation &&
      !signal?.aborted &&
      !document.hidden;
    const verified = await verifyDevicePassword(
      window.localStorage,
      currentPassword,
    );
    if (!isActive()) return;
    if (!verified) throw new Error("裝置密語不正確");
    await vault.replaceAllWithCommit(
      importedCases,
      password,
      async () => {
        if (!isActive()) throw new Error("匯入作業已中止");
      },
      isActive,
    );
    if (!isActive()) return;
    setCases(sortDueCases(importedCases));
  }

  async function recoverBackup(
    importedCases: LocalCase[],
    newPassword: string,
  ): Promise<void> {
    if (!vault) throw new Error("本機儲存不可用");
    const generation = sessionGenerationRef.current;
    const signal = sessionAbortControllerRef.current?.signal;
    const isActive = () =>
      sessionGenerationRef.current === generation &&
      !signal?.aborted &&
      !document.hidden;
    await recoverEncryptedCases({
      vault,
      storage: window.localStorage,
      cases: importedCases,
      newPassword,
      isActive,
    });
    if (!isActive()) return;
    await openSession(newPassword);
  }

  async function deleteCase(item: LocalCase): Promise<void> {
    if (!vault || !queue) throw new Error("本機儲存不可用，事件尚未刪除。");
    if (item.cloudEventId) {
      try {
        await queue.enqueue({
          id: crypto.randomUUID(),
          method: "DELETE",
          path: `/api/events/${item.cloudEventId}`,
        });
      } catch {
        throw new Error("無法排程雲端刪除，本機事件保持不變。");
      }
    }
    await vault.delete(item.localId);
    setCases((current) =>
      current.filter(({ localId }) => localId !== item.localId),
    );
    if (item.cloudEventId && syncPreference === "enabled" && password) {
      void flushQueue(password);
    }
  }

  async function clearLocalDeviceData(): Promise<string[]> {
    if (!vault || !queue) throw new Error("本機儲存不可用");
    const failures: string[] = [];
    try {
      await deleteProductCaches();
    } catch {
      failures.push("PWA 快取");
    }
    try {
      await vault.destroy();
    } catch {
      failures.push("本機案件");
    }
    try {
      await queue.destroy();
    } catch {
      failures.push("同步佇列");
    }
    let settingsFailed = false;
    for (const key of [
      DEVICE_PASSWORD_STORAGE_KEY,
      DEVICE_UNLOCK_FAILURE_STORAGE_KEY,
      PENDING_RECOVERY_STORAGE_KEY,
      SYNC_PREFERENCE_STORAGE_KEY,
      WORKSPACE_STORAGE_KEY,
    ]) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        settingsFailed = true;
      }
    }
    if (settingsFailed) failures.push("裝置設定");
    return failures;
  }

  async function clearLocalOnly(): Promise<void> {
    const failures = await clearLocalDeviceData();
    if (failures.length > 0) {
      throw new Error(
        `${failures.join("、")}未能清除；其餘本機資料與同步憑證已移除，可再次執行清除。`,
      );
    }
    window.location.reload();
  }

  async function clearCloudAndLocal(): Promise<void> {
    if (!navigator.onLine || !workspaceClient || !password) {
      throw new Error("雲端資料尚未刪除，本機資料保持不變，請稍後再試。");
    }
    try {
      await workspaceClient.deleteWorkspace(password);
    } catch {
      throw new Error("雲端資料尚未刪除，本機資料保持不變，請稍後再試。");
    }
    const failures = await clearLocalDeviceData();
    if (failures.length > 0) {
      throw new Error(
        `雲端資料已刪除，但${failures.join("、")}未能清除；可再次執行只清除此裝置。`,
      );
    }
    window.location.reload();
  }

  if (mode === "loading" || !recoveryReady) {
    return (
      <main className="screen lock-screen">
        {recoveryError ? (
          <p role="alert">{recoveryError}</p>
        ) : (
          <p role="status">正在檢查本機裝置鎖定狀態…</p>
        )}
      </main>
    );
  }
  if (!password) {
    return (
      <DeviceLock
        key={`${mode}-${unlockBlockedUntil}`}
        mode={mode}
        error={error}
        blockedUntil={unlockBlockedUntil}
        onSubmit={handlePasswordSubmit}
      >
        {mode === "setup" ? (
          <BackupImportForm
            setup
            existingIds={() => vault?.listIds() ?? Promise.resolve([])}
            operationSignal={sessionSignal}
            onConfirm={recoverBackup}
          />
        ) : null}
      </DeviceLock>
    );
  }
  const sessionContent = creating ? (
    !vault ? (
      <main className="screen">
        <p role="status">正在準備本機安全儲存空間…</p>
      </main>
    ) : (
      <CaseFlow
        password={password}
        initialItem={selectedCase ?? undefined}
        onAutosave={(item) => vault.save(item, password)}
        onComplete={completeCase}
        onExit={async () => {
          setSelectedCase(null);
          setCreating(false);
          await refreshCases();
        }}
      />
    )
  ) : (
    <HomeScreen
      cases={cases}
      loading={casesLoading}
      error={casesError}
      syncStatus={syncStatus}
      syncPreference={syncPreference}
      permanentFailures={permanentFailures}
      onSyncPreferenceChange={handleSyncPreferenceChange}
      onCreate={() => {
        setSelectedCase(null);
        setCreating(true);
      }}
      onOpen={(item) => {
        setSelectedCase(item);
        setCreating(true);
      }}
      onRestart={(item) => {
        setSelectedCase({ ...item, flowStep: "facts" });
        setCreating(true);
      }}
      onExportBackup={exportBackup}
      onImportBackup={importBackup}
      backupOperationSignal={sessionSignal}
      hasCloudWorkspace={
        syncPreference === "enabled" &&
        hasEncryptedWorkspaceToken(window.localStorage)
      }
      onDeleteCase={deleteCase}
      onClearLocal={clearLocalOnly}
      onClearCloudAndLocal={clearCloudAndLocal}
    />
  );

  return (
    <div className="app-frame">
      <header className="app-header">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">
            親
          </span>
          <div>
            <strong>親師導航員</strong>
            <span>敏感內容只留在這台裝置</span>
          </div>
        </div>
        <div className="header-actions">
          <button
            className="session-lock button-tertiary"
            type="button"
            onClick={lockSession}
          >
            立即鎖定
          </button>
        </div>
      </header>
      {sessionContent}
    </div>
  );
}

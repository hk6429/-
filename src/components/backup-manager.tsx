"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { PasswordField } from "@/components/password-field";
import type { LocalCase } from "@/lib/domain/case";
import {
  getDevicePasswordIssue,
  isAcceptableDevicePassword,
} from "@/lib/security/password";
import {
  importEncryptedCaseBackup,
  MAX_BACKUP_SOURCE_BYTES,
} from "@/lib/storage/backup";

async function readBackupFile(file: File): Promise<string> {
  if (file.size > MAX_BACKUP_SOURCE_BYTES) {
    throw new Error("備份檔超過 5 MiB 上限");
  }
  return file.text();
}

export function BackupImportForm({
  setup,
  existingIds,
  operationSignal,
  onConfirm,
}: {
  setup: boolean;
  existingIds: string[] | (() => Promise<string[]>);
  operationSignal?: AbortSignal;
  onConfirm: (
    cases: LocalCase[],
    devicePassword: string,
  ) => Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [backupPassword, setBackupPassword] = useState("");
  const [devicePassword, setDevicePassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [preview, setPreview] = useState<LocalCase[] | null>(null);
  const [resolvedExistingIds, setResolvedExistingIds] = useState<string[]>(
    Array.isArray(existingIds) ? existingIds : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passwordFieldsGeneration, setPasswordFieldsGeneration] = useState(0);
  const conflicts = preview?.filter(({ localId }) =>
    resolvedExistingIds.includes(localId),
  ).length ?? 0;
  const operationGenerationRef = useRef(0);
  const mountedRef = useRef(false);
  const previousSignalRef = useRef(operationSignal);
  const devicePasswordIssue =
    setup && devicePassword.length > 0
      ? getDevicePasswordIssue(devicePassword)
      : null;
  const confirmationIssue =
    setup &&
    confirmation.length > 0 &&
    devicePassword.trim() !== confirmation.trim()
      ? "兩次輸入的新裝置密語不一致"
      : null;
  const fileError = error === "請先選擇備份檔";
  const sourceError = error?.startsWith("無法讀取備份") ?? false;
  const globalErrorId = "backup-import-error";
  const interrupt = useCallback(() => {
    operationGenerationRef.current += 1;
    if (!mountedRef.current) return;
    setBusy(false);
    setPreview(null);
    setError(null);
    setBackupPassword("");
    setDevicePassword("");
    setConfirmation("");
    setPasswordFieldsGeneration((current) => current + 1);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const interruptWhenHidden = () => {
      if (document.hidden) interrupt();
    };
    window.addEventListener("pagehide", interrupt);
    document.addEventListener("visibilitychange", interruptWhenHidden);
    return () => {
      mountedRef.current = false;
      operationGenerationRef.current += 1;
      window.removeEventListener("pagehide", interrupt);
      document.removeEventListener("visibilitychange", interruptWhenHidden);
    };
  }, [interrupt]);

  useEffect(() => {
    if (previousSignalRef.current !== operationSignal) {
      interrupt();
      previousSignalRef.current = operationSignal;
    }
    if (!operationSignal) return;
    if (operationSignal.aborted) {
      interrupt();
      return;
    }
    operationSignal.addEventListener("abort", interrupt);
    return () => operationSignal.removeEventListener("abort", interrupt);
  }, [interrupt, operationSignal]);

  const resetPreview = () => {
    operationGenerationRef.current += 1;
    setBusy(false);
    setPreview(null);
    setError(null);
  };
  async function inspect(): Promise<void> {
    const generation = operationGenerationRef.current;
    const isActive = () =>
      operationGenerationRef.current === generation &&
      !operationSignal?.aborted &&
      !document.hidden;
    setError(null);
    if (!file) {
      setError("請先選擇備份檔");
      return;
    }
    if (
      setup &&
      (!isAcceptableDevicePassword(devicePassword) ||
        devicePassword.trim() !== confirmation.trim())
    ) {
      setError("新裝置密語不符合規則，或兩次輸入不一致");
      return;
    }
    setBusy(true);
    try {
      const source = await readBackupFile(file);
      if (!isActive()) return;
      const imported = await importEncryptedCaseBackup(
        source,
        backupPassword,
      );
      if (!isActive()) return;
      const currentIds = Array.isArray(existingIds)
        ? existingIds
        : await existingIds();
      if (!isActive()) return;
      setResolvedExistingIds(currentIds);
      setPreview(imported);
    } catch {
      if (!isActive()) return;
      setPreview(null);
      setError("無法讀取備份：檔案、版本或備份檔密碼不正確");
    } finally {
      if (
        mountedRef.current &&
        operationGenerationRef.current === generation
      ) {
        setBusy(false);
      }
    }
  }

  const fields = (
    <>
      <label htmlFor={setup ? "setup-backup-file" : "home-backup-file"}>
        備份檔
      </label>
      <input
        id={setup ? "setup-backup-file" : "home-backup-file"}
        type="file"
        accept=".json,application/json"
        aria-invalid={fileError || sourceError || undefined}
        aria-describedby={
          fileError || sourceError ? globalErrorId : undefined
        }
        onChange={(event) => {
          setFile(event.target.files?.[0] ?? null);
          resetPreview();
        }}
      />
      <PasswordField
        key={`backup-${passwordFieldsGeneration}`}
        id={setup ? "setup-backup-password" : "import-backup-password"}
        label="備份檔密碼"
        minLength={10}
        value={backupPassword}
        invalid={sourceError}
        describedBy={sourceError ? globalErrorId : undefined}
        onChange={(value) => {
          setBackupPassword(value);
          resetPreview();
        }}
      />
      <PasswordField
        key={`device-${passwordFieldsGeneration}`}
        id={setup ? "new-device-password" : "replace-device-password"}
        label={setup ? "新裝置密語" : "目前裝置密語"}
        minLength={setup ? 12 : 1}
        value={devicePassword}
        invalid={Boolean(devicePasswordIssue)}
        error={devicePasswordIssue}
        onChange={(value) => {
          setDevicePassword(value);
          resetPreview();
        }}
      />
      {setup ? (
        <PasswordField
          key={`confirmation-${passwordFieldsGeneration}`}
          id="new-device-password-confirmation"
          label="確認新裝置密語"
          minLength={12}
          value={confirmation}
          invalid={Boolean(confirmationIssue)}
          error={confirmationIssue}
          onChange={(value) => {
            setConfirmation(value);
            resetPreview();
          }}
        />
      ) : null}
      <button type="button" disabled={busy} onClick={() => void inspect()}>
        檢查備份
      </button>
      {error ? (
        <p id={globalErrorId} role="alert">
          {error}
        </p>
      ) : null}
      {preview ? (
        <div role="status">
          <p>備份共 {preview.length} 筆，與目前資料衝突 {conflicts} 筆。</p>
          <p>匯入會取代這台裝置上的全部案件，不會合併。</p>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              const generation = operationGenerationRef.current;
              const isActive = () =>
                operationGenerationRef.current === generation &&
                !operationSignal?.aborted &&
                !document.hidden;
              setBusy(true);
              setError(null);
              try {
                await onConfirm(preview, devicePassword.trim());
              } catch {
                if (isActive()) {
                  setError("匯入失敗；原有本機資料未變更");
                }
              } finally {
                if (
                  mountedRef.current &&
                  operationGenerationRef.current === generation
                ) {
                  setBusy(false);
                }
              }
            }}
          >
            {setup ? "確認匯入並建立裝置密語" : "確認取代全部本機案件"}
          </button>
        </div>
      ) : null}
    </>
  );

  if (setup) {
    return (
      <section aria-label="從加密備份復原">
        <details>
          <summary>已有備份？從加密備份復原</summary>
          <div>
            <h2>從加密備份復原</h2>
            {fields}
          </div>
        </details>
      </section>
    );
  }

  return (
    <section aria-labelledby="import-title">
      <h2 id="import-title">匯入加密備份</h2>
      {fields}
    </section>
  );
}

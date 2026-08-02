"use client";

import { useEffect, useState } from "react";

import {
  getDevicePasswordIssue,
  MIN_DEVICE_PASSWORD_LENGTH,
  isAcceptableDevicePassword,
  normalizePassword,
} from "@/lib/security/password";
import { PasswordField } from "@/components/password-field";

function setupPasswordIssue(password: string): string | null {
  return password.length > 0 ? getDevicePasswordIssue(password) : null;
}

export function DeviceLock({
  mode,
  error,
  blockedUntil = 0,
  onSubmit,
  children,
}: {
  mode: "setup" | "unlock";
  error: string | null;
  blockedUntil?: number;
  onSubmit: (password: string) => Promise<void>;
  children?: React.ReactNode;
}) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const isSetup = mode === "setup";
  const passwordIssue = isSetup ? setupPasswordIssue(password) : null;
  const confirmationIssue =
    isSetup &&
    confirmation.length > 0 &&
    normalizePassword(password) !== normalizePassword(confirmation)
      ? "兩次輸入的裝置密語不一致"
      : null;
  const isPasswordAcceptable = isSetup
    ? isAcceptableDevicePassword(password) &&
      isAcceptableDevicePassword(confirmation) &&
      !confirmationIssue
    : normalizePassword(password).length > 0;
  const remainingSeconds = Math.max(0, Math.ceil((blockedUntil - now) / 1_000));
  const displayedError = error?.replaceAll("裝置密碼", "裝置密語") ?? null;
  const globalError =
    remainingSeconds > 0
      ? `請等待 ${remainingSeconds} 秒後再試。`
      : (validationError ?? displayedError);

  useEffect(() => {
    if (blockedUntil <= Date.now()) {
      return;
    }
    const timer = window.setInterval(() => {
      const currentTime = Date.now();
      setNow(currentTime);
      if (currentTime >= blockedUntil) {
        window.clearInterval(timer);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [blockedUntil]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    if (
      isSetup &&
      normalizePassword(password) !== normalizePassword(confirmation)
    ) {
      setValidationError("兩次輸入的裝置密語不一致");
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(normalizePassword(password));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="screen lock-screen">
      <header className="lock-hero">
        <p className="eyebrow">敏感資料只留在這台裝置</p>
        <h1>{isSetup ? "設定裝置密語" : "解鎖親師導航員"}</h1>
        <p className="trust-center">
          完整事件會先在這台裝置加密；沒有裝置密語，就無法讀取內容。
        </p>
      </header>
      <form onSubmit={handleSubmit}>
        {isSetup ? (
          <div id="device-password-guidance">
            <p>請設定一組只用於這台裝置、自己記得住的裝置密語：</p>
            <ul>
              <li>至少 12 個非空白字元，建議組合多個容易記住的詞。</li>
              <li>不能全部是空白。</li>
              <li>避開全數字、連號與常見弱密語。</li>
              <li>不要只重複同一個字元。</li>
            </ul>
            <p className="warning-message">
              忘記裝置密語後，既有案件將無法解開或復原；本服務也無法替你重設。
            </p>
          </div>
        ) : null}
        <PasswordField
          id="device-password"
          name="device-password"
          label="裝置密語"
          value={password}
          minLength={isSetup ? MIN_DEVICE_PASSWORD_LENGTH : 1}
          required
          describedBy={[
            isSetup ? "device-password-guidance" : null,
            globalError ? "device-lock-error" : null,
          ]
            .filter(Boolean)
            .join(" ")}
          invalid={Boolean(passwordIssue || (!isSetup && displayedError))}
          error={passwordIssue}
          autoComplete={isSetup ? "new-password" : "current-password"}
          onChange={setPassword}
        />
        {isSetup ? (
          <PasswordField
            id="device-password-confirmation"
            name="device-password-confirmation"
            label="確認裝置密語"
            value={confirmation}
            minLength={MIN_DEVICE_PASSWORD_LENGTH}
            required
            autoComplete="new-password"
            invalid={Boolean(confirmationIssue || validationError)}
            error={confirmationIssue}
            onChange={setConfirmation}
          />
        ) : null}
        {globalError ? (
          <p id="device-lock-error" className="error-message" role="alert">
            {globalError}
          </p>
        ) : null}
        <button
          className="button-primary"
          type="submit"
          disabled={!isPasswordAcceptable || submitting || remainingSeconds > 0}
        >
          {isSetup ? "設定裝置密語" : "解鎖"}
        </button>
      </form>
      {children}
    </main>
  );
}

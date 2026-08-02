"use client";

import { useEffect, useState } from "react";
import { groupCasesForHome, type LocalCase } from "@/lib/domain/case";
import type { SyncPreference } from "@/lib/storage/sync-preference";
import { BackupImportForm } from "./backup-manager";
import { ConfirmDialog } from "./confirm-dialog";
import { PasswordField } from "./password-field";

const statusLabels: Record<LocalCase["status"], string> = {
  draft: "草稿",
  ready: "準備聯繫",
  contacted: "已聯繫",
  observing: "持續觀察",
  contact_again: "需要再次聯繫",
  referred: "已轉介",
  completed: "已完成",
};

const channelLabels: Record<NonNullable<LocalCase["channel"]>, string> = {
  line: "LINE",
  phone: "電話",
  meeting: "面談",
};

const categoryLabels: Record<NonNullable<LocalCase["category"]>, string> = {
  learning: "學習",
  behavior: "行為",
  attendance: "出缺席",
  peer: "同儕互動",
  other: "其他",
};

function caseSummary(item: LocalCase): string {
  const category = item.category ? categoryLabels[item.category] : "未分類";
  const createdAt = new Date(item.createdAt);
  const createdLabel = Number.isNaN(createdAt.getTime())
    ? "日期未明"
    : `${createdAt.getUTCMonth() + 1}月${createdAt.getUTCDate()}日`;
  const normalizedId = item.localId.replace(/[^a-z0-9]/giu, "").toUpperCase();
  const code = normalizedId.slice(-4).padStart(4, "0");
  return `${category}事件｜${createdLabel}｜代碼 ${code}`;
}

export function HomeScreen({
  cases,
  today = new Date().toLocaleDateString("en-CA"),
  loading,
  error,
  syncStatus,
  syncPreference,
  permanentFailures,
  onSyncPreferenceChange,
  onCreate,
  onOpen,
  onRestart,
  onExportBackup,
  onImportBackup,
  backupOperationSignal,
  hasCloudWorkspace,
  onDeleteCase,
  onClearLocal,
  onClearCloudAndLocal,
}: {
  cases: LocalCase[];
  today?: string;
  loading: boolean;
  error: string | null;
  syncStatus: string;
  syncPreference: SyncPreference;
  permanentFailures: number;
  onSyncPreferenceChange: (
    preference: Exclude<SyncPreference, "undecided">,
  ) => void;
  onCreate: () => void;
  onOpen: (item: LocalCase) => void;
  onRestart: (item: LocalCase) => void;
  onExportBackup: (
    currentPassword: string,
    backupPassword: string,
  ) => Promise<void>;
  onImportBackup: (
    cases: LocalCase[],
    currentPassword: string,
  ) => Promise<void>;
  backupOperationSignal?: AbortSignal;
  hasCloudWorkspace: boolean;
  onDeleteCase: (item: LocalCase) => Promise<void>;
  onClearLocal: () => Promise<void>;
  onClearCloudAndLocal: () => Promise<void>;
}) {
  const [showBackup, setShowBackup] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [backupPassword, setBackupPassword] = useState("");
  const [backupError, setBackupError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LocalCase | null>(null);
  const [clearMode, setClearMode] = useState<"local" | "cloud" | null>(null);
  const [clearConfirmation, setClearConfirmation] = useState("");
  const [dangerError, setDangerError] = useState<string | null>(null);
  const [dangerBusy, setDangerBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  async function runDangerAction(action: () => Promise<void>): Promise<void> {
    setDangerBusy(true);
    setDangerError(null);
    try {
      await action();
      setDeleteTarget(null);
      setClearMode(null);
      setClearConfirmation("");
    } catch (cause) {
      setDangerError(
        cause instanceof Error ? cause.message : "操作失敗，請稍後再試。",
      );
    } finally {
      setDangerBusy(false);
    }
  }

  const groupedCases = groupCasesForHome(cases, today);

  function renderCaseCard(item: LocalCase) {
    const summary = caseSummary(item);
    const unfinished = item.status !== "completed";

    return (
      <article className="case-card" key={item.localId}>
        <div className="case-card-header">
          <h3>{summary}</h3>
          <span className="status-chip">{statusLabels[item.status]}</span>
        </div>
        <div className="case-card-meta">
          <span>
            {item.channel ? channelLabels[item.channel] : "尚未選擇方式"}
          </span>
          <span>追蹤日期：{item.followUpAt ?? "尚未排定"}</span>
        </div>
        <div className="case-card-actions">
          <button
            className="button-primary"
            type="button"
            aria-label={`${unfinished ? "繼續填寫" : "開啟事件"} ${summary}`}
            onClick={() => onOpen(item)}
          >
            {unfinished ? "繼續填寫" : "開啟事件"}
          </button>
          {item.status === "ready" && item.selectedDraft.trim() ? (
            <button
              className="button-secondary"
              type="button"
              aria-label={`複製準備聯繫草稿 ${summary}`}
              onClick={async () => {
                await navigator.clipboard.writeText(item.selectedDraft);
                setCopiedId(item.localId);
              }}
            >
              複製草稿
            </button>
          ) : null}
        </div>
        {copiedId === item.localId ? <p role="status">草稿已複製</p> : null}
        <details className="case-more">
          <summary>更多</summary>
          {unfinished ? (
            <button
              className="button-tertiary"
              type="button"
              aria-label={`從頭檢視 ${summary}`}
              onClick={() => onRestart(item)}
            >
              從頭檢視
            </button>
          ) : null}
          <button
            className="button-danger"
            type="button"
            aria-label={`永久刪除 ${summary}`}
            onClick={() => {
              setDangerError(null);
              setDeleteTarget(item);
            }}
          >
            永久刪除
          </button>
        </details>
      </article>
    );
  }

  function renderGroup(
    id: string,
    title: string,
    items: LocalCase[],
    emptyMessage: string,
  ) {
    return (
      <section className="case-group" aria-labelledby={id}>
        <h2 id={id}>
          {title}（{items.length}）
        </h2>
        {items.length === 0 ? (
          <p className="empty-state">{emptyMessage}</p>
        ) : (
          items.map(renderCaseCard)
        )}
      </section>
    );
  }

  return (
    <main className="screen home-dashboard">
      <header className="home-hero">
        <div className="home-hero-copy">
          <p className="eyebrow">今天先處理一件事就好</p>
          <h1>親師導航員</h1>
          <p>先看需要處理的事件，再決定今天要聯絡或追蹤哪一件。</p>
        </div>
        <button className="primary-action" type="button" onClick={onCreate}>
          建立新的溝通事件
        </button>
      </header>
      {syncPreference === "undecided" ? (
        <section className="sync-card" aria-labelledby="sync-preference-title">
          <h2 id="sync-preference-title">資料要怎麼保存？</h2>
          <p>若還不確定，建議先只存在這台裝置，之後可以再更改。</p>
          <div className="sync-choice-grid">
            <article className="sync-choice">
              <h3>只存這台裝置</h3>
              <p>完整事件只留在目前裝置，不建立匿名雲端追蹤。</p>
              <button
                className="button-primary"
                type="button"
                onClick={() => onSyncPreferenceChange("local-only")}
              >
                只存這台裝置（建議先用）
              </button>
            </article>
            <article className="sync-choice">
              <h3>匿名同步追蹤狀態</h3>
              <p>只同步分類、狀態與追蹤日期，換網路後也能補送待辦狀態。</p>
              <p>不會傳送姓名、事件內文、溝通草稿或家長回應。</p>
              <button
                className="button-secondary"
                type="button"
                onClick={() => onSyncPreferenceChange("enabled")}
              >
                啟用匿名同步
              </button>
            </article>
          </div>
          <details>
            <summary>查看傳送資料細節</summary>
            <p>
              匿名同步只傳送 eventId、category、status、followUpAt、
              clientUpdatedAt。
            </p>
            <p>雲端服務使用 Cloudflare Workers 與 Neon。</p>
            <p>啟用後不會自動上傳既有的本機事件。</p>
          </details>
        </section>
      ) : (
        <div className="home-mode-row">
          <p className="status-banner" role="status">
            資料模式：
            {syncPreference === "enabled"
              ? "匿名同步已啟用"
              : "只存這台裝置"}
            {syncStatus &&
            syncStatus !== "本機模式" &&
            syncStatus !== "匿名同步已啟用"
              ? `｜${syncStatus}`
              : ""}
          </p>
        </div>
      )}
      {syncPreference === "enabled" && permanentFailures > 0 ? (
        <p role="alert">有 {permanentFailures} 筆匿名同步需要處理</p>
      ) : null}
      {loading ? <p role="status">正在讀取本機案件…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {!loading && !error ? (
        <div className="case-overview-grid">
          {renderGroup(
            "due-title",
            "逾期／今天",
            groupedCases.due,
            "今天沒有到期事件。",
          )}
          {renderGroup(
            "upcoming-title",
            "近期追蹤",
            groupedCases.upcoming,
            "目前沒有近期追蹤。",
          )}
          {renderGroup(
            "drafts-title",
            "尚未完成的草稿",
            groupedCases.drafts,
            "目前沒有未完成草稿。",
          )}
          <details className="case-group completed-cases">
            <summary>已完成（{groupedCases.completed.length}）</summary>
            {groupedCases.completed.length === 0 ? (
              <p className="empty-state">目前沒有已完成案件。</p>
            ) : (
              groupedCases.completed.map(renderCaseCard)
            )}
          </details>
        </div>
      ) : null}
      <details className="home-secondary settings-panel">
        <summary>資料、隱私與說明</summary>
        {syncPreference !== "undecided" ? (
          <section aria-labelledby="sync-settings-title">
            <h2 id="sync-settings-title">資料保存與同步</h2>
            <p>
              {syncPreference === "enabled"
                ? "目前只同步匿名追蹤欄位，完整事件仍留在這台裝置。"
                : "目前完整事件只保存在這台裝置。"}
            </p>
            <button
              type="button"
              onClick={() =>
                onSyncPreferenceChange(
                  syncPreference === "enabled" ? "local-only" : "enabled",
                )
              }
            >
              {syncPreference === "enabled" ? "停用匿名同步" : "啟用匿名同步"}
            </button>
            <details>
              <summary>查看匿名同步資料細節</summary>
              <p>
                只同步 eventId、category、status、followUpAt、
                clientUpdatedAt；不傳送姓名、事件內文、草稿或家長回應。
              </p>
            </details>
          </section>
        ) : null}
        <section aria-labelledby="help-privacy-title">
          <h2 id="help-privacy-title">使用說明與隱私</h2>
          <p>完整案件以裝置密語加密後留在這台裝置。</p>
          <ul>
            <li>忘記裝置密語後，既有案件無法復原。</li>
            <li>個資偵測只是提醒，送出前仍要由老師逐字確認。</li>
            <li>涉及立即安全風險時，應先依校內正式流程處理。</li>
            <li>切換到背景或閒置 15 分鐘後，系統會自動鎖定。</li>
          </ul>
        </section>
        <section aria-labelledby="data-management-title">
          <h2 id="data-management-title">資料管理與備份</h2>
          <button
            type="button"
            onClick={() => setShowBackup((value) => !value)}
          >
            {showBackup ? "收合資料管理" : "開啟資料管理"}
          </button>
          {showBackup ? (
            <>
              <h3>匯出全部案件</h3>
              <PasswordField
                id="export-device-password"
                label="目前裝置密語"
                value={currentPassword}
                autoComplete="current-password"
                onChange={setCurrentPassword}
              />
              <PasswordField
                id="export-backup-password"
                label="備份檔密碼"
                minLength={10}
                value={backupPassword}
                autoComplete="new-password"
                onChange={setBackupPassword}
              />
              <button
                type="button"
                onClick={async () => {
                  setBackupError(null);
                  try {
                    await onExportBackup(currentPassword, backupPassword);
                  } catch {
                    setBackupError("匯出失敗：請確認目前裝置密語與備份檔密碼");
                  }
                }}
              >
                匯出加密備份
              </button>
              {backupError ? <p role="alert">{backupError}</p> : null}
              <BackupImportForm
                setup={false}
                existingIds={cases.map(({ localId }) => localId)}
                operationSignal={backupOperationSignal}
                onConfirm={onImportBackup}
              />
              <article>
                <h3>刪除雲端與本機資料</h3>
                {syncPreference === "enabled" && hasCloudWorkspace ? (
                  <>
                    <p>會刪除匿名工作區、雲端追蹤事件、本機案件與裝置設定。</p>
                    <button
                      type="button"
                      disabled={!online || dangerBusy}
                      onClick={() => {
                        setDangerError(null);
                        setClearConfirmation("");
                        setClearMode("cloud");
                      }}
                    >
                      刪除雲端與這台裝置的全部資料
                    </button>
                    {!online ? <p>目前離線，請連線後再刪除雲端資料。</p> : null}
                  </>
                ) : (
                  <p>目前沒有可由這台裝置刪除的匿名雲端工作區。</p>
                )}
              </article>
              <article>
                <h3>只清除本機資料</h3>
                <p>會清除這台裝置上的案件、同步佇列、備份設定與裝置密語。</p>
                <button
                  type="button"
                  disabled={dangerBusy}
                  onClick={() => {
                    setDangerError(null);
                    setClearConfirmation("");
                    setClearMode("local");
                  }}
                >
                  只清除這台裝置
                </button>
              </article>
            </>
          ) : null}
        </section>
      </details>
      {dangerError ? <p role="alert">{dangerError}</p> : null}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="永久刪除這筆事件？"
        confirmLabel="永久刪除這筆事件"
        confirmClassName="button-danger"
        busy={dangerBusy}
        onConfirm={() => {
          if (deleteTarget) {
            void runDangerAction(() => onDeleteCase(deleteTarget));
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      >
        {deleteTarget ? <p>{caseSummary(deleteTarget)}</p> : null}
        <p>刪除後無法復原。</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={clearMode !== null}
        title={
          clearMode === "cloud"
            ? "刪除雲端與這台裝置的全部資料？"
            : "只清除這台裝置？"
        }
        confirmLabel={
          clearMode === "cloud" ? "確認刪除全部資料" : "確認只清除此裝置"
        }
        confirmClassName="button-danger"
        busy={dangerBusy}
        confirmDisabled={
          clearMode === null ||
          (clearMode === "cloud" && !online) ||
          clearConfirmation !==
            (clearMode === "cloud" ? "刪除全部資料" : "只清除此裝置")
        }
        onConfirm={() => {
          if (clearMode) {
            void runDangerAction(
              clearMode === "cloud" ? onClearCloudAndLocal : onClearLocal,
            );
          }
        }}
        onCancel={() => setClearMode(null)}
      >
        {clearMode ? (
          <>
            {clearMode === "cloud" ? (
              <ul>
                <li>刪除匿名雲端工作區與全部追蹤事件</li>
                <li>清除這台裝置上的全部案件與同步佇列</li>
                <li>移除裝置密語與本機設定</li>
              </ul>
            ) : hasCloudWorkspace ? (
              <p>
                雲端匿名追蹤資料不會一起刪除，也無法由這台裝置稍後自動刪除。
              </p>
            ) : (
              <p>這台裝置目前沒有匿名雲端資料。</p>
            )}
            <label htmlFor="clear-data-confirmation">
              {clearMode === "cloud"
                ? "輸入「刪除全部資料」以確認"
                : "輸入「只清除此裝置」以確認"}
            </label>
            <input
              id="clear-data-confirmation"
              value={clearConfirmation}
              onChange={(event) => setClearConfirmation(event.target.value)}
            />
          </>
        ) : null}
      </ConfirmDialog>
    </main>
  );
}

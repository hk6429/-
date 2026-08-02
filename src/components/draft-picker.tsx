"use client";

import { useState } from "react";

import type { DraftVariants } from "@/lib/domain/case";
import { ConfirmDialog } from "./confirm-dialog";

const draftLabels = {
  gentle: "溫和版",
  direct: "直接版",
  collaborative: "協作版",
} as const;

const draftDescriptions = {
  gentle: "適合先降低壓力、溫和開場",
  direct: "適合快速確認事實與下一步",
  collaborative: "適合邀請家長一起找方法",
} as const;

type DraftKey = keyof typeof draftLabels;

const finalCheckItems = [
  {
    key: "facts",
    label: "只有可觀察事實，沒有把推測當成事實",
  },
  {
    key: "questions",
    label: "待確認事項是中性問句",
  },
  {
    key: "respect",
    label: "語氣尊重並邀請家長補充",
  },
  {
    key: "risk",
    label: "沒有需先依校內流程處理的危機或高風險內容",
  },
] as const;

type FinalCheckKey = (typeof finalCheckItems)[number]["key"];

function matchingDraft(
  drafts: DraftVariants,
  selected: string,
): DraftKey | null {
  return (Object.keys(draftLabels) as DraftKey[]).find(
    (key) => drafts[key] === selected,
  ) ?? null;
}

export function DraftPicker(props: {
  drafts: DraftVariants;
  selected: string;
  onSelect: (value: string) => void;
}) {
  const [activeKey, setActiveKey] = useState<DraftKey | null>(() =>
    matchingDraft(props.drafts, props.selected),
  );
  const [pendingKey, setPendingKey] = useState<DraftKey | null>(null);
  const [undoSelection, setUndoSelection] = useState<{
    text: string;
    key: DraftKey | null;
  } | null>(null);
  const [completedChecks, setCompletedChecks] = useState<
    Set<FinalCheckKey>
  >(() => new Set());
  const [copyStatus, setCopyStatus] = useState<
    "idle" | "copied" | "failed"
  >("idle");
  const manuallyEdited =
    props.selected.trim().length > 0 &&
    (activeKey === null || props.selected !== props.drafts[activeKey]);
  const finalCheckComplete =
    completedChecks.size === finalCheckItems.length;

  function invalidateFinalCheck(): void {
    setCompletedChecks(new Set());
    setCopyStatus("idle");
  }

  function selectDraft(key: DraftKey): void {
    if (manuallyEdited) {
      setPendingKey(key);
      return;
    }
    setActiveKey(key);
    setUndoSelection(null);
    invalidateFinalCheck();
    props.onSelect(props.drafts[key]);
  }

  function overwriteWithPending(): void {
    if (!pendingKey) return;
    setUndoSelection({ text: props.selected, key: activeKey });
    setActiveKey(pendingKey);
    invalidateFinalCheck();
    props.onSelect(props.drafts[pendingKey]);
    setPendingKey(null);
  }

  function undoSwitch(): void {
    if (!undoSelection) return;
    setActiveKey(undoSelection.key);
    invalidateFinalCheck();
    props.onSelect(undoSelection.text);
    setUndoSelection(null);
  }

  async function copyDraft(): Promise<void> {
    try {
      await navigator.clipboard.writeText(props.selected);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  return (
    <section className="draft-picker">
      <h2>選擇並編輯草稿</h2>
      <div className="draft-options" role="group" aria-label="選擇草稿語氣">
        {(Object.keys(draftLabels) as Array<keyof typeof draftLabels>).map(
          (key) => (
            <button
              key={key}
              type="button"
              className="draft-card"
              aria-label={draftLabels[key]}
              aria-pressed={activeKey === key}
              onClick={() => selectDraft(key)}
            >
              <strong>{draftLabels[key]}</strong>
              <span>{draftDescriptions[key]}</span>
            </button>
          ),
        )}
      </div>
      {pendingKey ? (
        <ConfirmDialog
          open
          title="切換版本會覆寫目前的人工修改"
          cancelLabel="保留目前修改"
          confirmLabel={`使用${draftLabels[pendingKey]}並覆寫`}
          onCancel={() => setPendingKey(null)}
          onConfirm={overwriteWithPending}
        >
          <p>你可以保留目前文字，或明確改用另一個版本。</p>
        </ConfirmDialog>
      ) : null}
      {undoSelection ? (
        <button className="button-tertiary" type="button" onClick={undoSwitch}>
          復原上一版
        </button>
      ) : null}
      <div className="draft-editor-card">
        <p className="status-chip">
          目前選擇：
          {activeKey ? draftLabels[activeKey] : "老師自訂內容"}
        </p>
        <label htmlFor="selected-draft">老師確認後使用的草稿</label>
        <textarea
          id="selected-draft"
          value={props.selected}
          onChange={(event) => {
            invalidateFinalCheck();
            props.onSelect(event.target.value);
          }}
        />
      </div>
      <fieldset className="final-checklist">
        <legend>複製前最終檢核</legend>
        {finalCheckItems.map(({ key, label }) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={completedChecks.has(key)}
              onChange={(event) => {
                setCopyStatus("idle");
                setCompletedChecks((current) => {
                  const next = new Set(current);
                  if (event.target.checked) {
                    next.add(key);
                  } else {
                    next.delete(key);
                  }
                  return next;
                });
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <button
        className="button-primary"
        type="button"
        disabled={!props.selected.trim() || !finalCheckComplete}
        onClick={() => void copyDraft()}
      >
        複製草稿
      </button>
      {copyStatus === "copied" ? (
        <p role="status">草稿已複製</p>
      ) : copyStatus === "failed" ? (
        <p role="alert">無法自動複製，請選取上方文字手動複製。</p>
      ) : null}
    </section>
  );
}

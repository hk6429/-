"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  createEmptyCase,
  type CommunicationChannel,
  type CommunicationGoal,
  type ContactOutcome,
  type DraftVariants,
  type EventCategory,
  type FlowStep,
  type LocalCase,
} from "@/lib/domain/case";
import { composeLocalDrafts } from "@/lib/drafts/local-composer";
import { buildRedactedPreview } from "@/lib/security/redaction";
import { DraftPicker } from "./draft-picker";
import { FollowUpForm } from "./follow-up-form";
import {
  RedactionPreview,
  type RedactionPreviewSection,
} from "./redaction-preview";

type SaveStatus = "idle" | "saving" | "saved" | "error";
const localDraftMessage =
  "已使用本機溝通句型。你的事件內容不會傳送到外部服務。";
const factLabelPattern =
  /(?:很懶|懶惰|故意不交|故意搗蛋|家長不管|不負責任)/u;
const highRiskPattern =
  /(?:自傷|自殺|不想活|傷害自己|家暴|遭家人(?:毆打|打傷)|霸凌.{0,8}(?:威脅|恐嚇)|(?:威脅|恐嚇).{0,8}霸凌)/u;

const communicationGoalLabels: Record<CommunicationGoal, string> = {
  inform: "告知近況",
  understand: "了解原因",
  collaborate: "共同合作",
  confirm: "確認約定",
  other: "其他",
};

const communicationGoalGuidance: Record<CommunicationGoal, string> = {
  inform: "告知近況：讓家長先知道校內觀察，暫時不要求立即決定。",
  understand: "了解原因：想先聽見家長或學生的資訊，再一起判斷。",
  collaborate: "共同合作：希望一起形成可執行做法並分工。",
  confirm: "確認約定：雙方已討論，要核對共識與下一步。",
  other: "其他：上述目的都不完全適用，先寫清楚這次期待。",
};

const categoryLabels: Record<EventCategory, string> = {
  learning: "學習",
  behavior: "行為",
  attendance: "出缺席",
  peer: "同儕互動",
  other: "其他",
};

const stepDetails: Record<
  FlowStep,
  { number: number; name: string; minutes: number }
> = {
  facts: { number: 1, name: "釐清事實", minutes: 2 },
  goal: { number: 2, name: "準備溝通", minutes: 2 },
  preview: { number: 3, name: "匿名預覽", minutes: 1 },
  drafts: { number: 4, name: "選擇草稿", minutes: 2 },
  "follow-up": { number: 5, name: "聯絡結果與追蹤", minutes: 2 },
};

function StepIndicator({ step }: { step: FlowStep }) {
  const detail = stepDetails[step];
  return (
    <section className="header-context" aria-label="目前流程進度">
      <p className="eyebrow">
        步驟 {detail.number}／5｜{detail.name}｜約 {detail.minutes} 分鐘
      </p>
      <div
        className="flow-progress"
        role="progressbar"
        aria-label={`五步驟流程：目前第 ${detail.number} 步`}
        aria-valuemin={1}
        aria-valuemax={5}
        aria-valuenow={detail.number}
      >
        <span style={{ width: `${detail.number * 20}%` }} />
      </div>
    </section>
  );
}

function FlowActions({ children }: { children: React.ReactNode }) {
  return (
    <nav className="flow-actions" aria-label="流程操作">
      {children}
    </nav>
  );
}

function SaveHomeButton({
  disabled,
  onSave,
}: {
  disabled: boolean;
  onSave: () => void;
}) {
  return (
    <button
      className="button-secondary"
      type="button"
      aria-label="儲存草稿並回首頁"
      disabled={disabled}
      onClick={onSave}
    >
      儲存回首頁
    </button>
  );
}

function statusForOutcome(outcome: ContactOutcome) {
  if (outcome === "consensus") return "observing" as const;
  if (outcome === "referred") return "referred" as const;
  return "contact_again" as const;
}

function buildDraftPreview(item: LocalCase) {
  const redact = (text: string) =>
    buildRedactedPreview({
      text,
      studentName: item.studentName,
      guardianName: item.guardianName,
    });
  const facts = redact(item.observableFacts);
  const questions = redact(item.questionsToConfirm);
  const desiredAction = redact(item.desiredAction);
  const goal = item.communicationGoal
    ? communicationGoalLabels[item.communicationGoal]
    : "";
  const sections: RedactionPreviewSection[] = [
    {
      key: "facts",
      label: "可觀察事實",
      text: facts.text,
      signals: facts.signals,
    },
    {
      key: "questions",
      label: "待確認事項",
      text: questions.text,
      signals: questions.signals,
    },
    {
      key: "goal",
      label: "溝通目的",
      text: goal,
      signals: [],
    },
    {
      key: "action",
      label: "合作行動",
      text: desiredAction.text,
      signals: desiredAction.signals,
    },
  ];

  return {
    text: facts.text,
    questions: questions.text,
    desiredAction: desiredAction.text,
    goal,
    sections,
    signals: [
      ...facts.signals,
      ...questions.signals,
      ...desiredAction.signals,
    ],
  };
}

export function CaseFlow(props: {
  password: string;
  initialItem?: LocalCase;
  onAutosave: (item: LocalCase) => Promise<void>;
  onComplete: (item: LocalCase) => void | Promise<void>;
  onExit?: () => void | Promise<void>;
}) {
  const initial = useMemo(
    () =>
      props.initialItem
        ? { ...props.initialItem }
        : createEmptyCase(crypto.randomUUID(), new Date().toISOString()),
    [props.initialItem],
  );
  const [item, setItem] = useState(initial);
  const itemRef = useRef(initial);
  const [identityExpanded, setIdentityExpanded] = useState(
    () =>
      initial.studentName.trim().length > 0 ||
      initial.guardianName.trim().length > 0,
  );
  const [reflectionExpanded, setReflectionExpanded] = useState(
    () =>
      initial.teacherFeelings.trim().length > 0 ||
      initial.hypotheses.trim().length > 0 ||
      initial.questionsToConfirm.trim().length > 0,
  );
  const [step, setStep] = useState<FlowStep>(
    () => props.initialItem?.flowStep ?? "facts",
  );
  const [returningFromPreview, setReturningFromPreview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [highRiskDeclared, setHighRiskDeclared] = useState(false);
  const [formalSupportStarted, setFormalSupportStarted] = useState(false);
  const [localDraftNotice, setLocalDraftNotice] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveAnnouncement, setSaveAnnouncement] = useState("");
  const [editTarget, setEditTarget] =
    useState<RedactionPreviewSection["key"] | null>(null);
  const saveSequenceRef = useRef(0);
  const saveAnnouncementTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const factsInputRef = useRef<HTMLTextAreaElement>(null);
  const questionsInputRef = useRef<HTMLTextAreaElement>(null);
  const desiredActionRef = useRef<HTMLTextAreaElement>(null);
  const categoryLocked = Boolean(props.initialItem?.cloudEventId);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      saveSequenceRef.current += 1;
      if (saveAnnouncementTimerRef.current !== null) {
        window.clearTimeout(saveAnnouncementTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!returningFromPreview || !editTarget) return;
    if (step === "facts") {
      (editTarget === "questions"
        ? questionsInputRef.current
        : factsInputRef.current
      )?.focus();
    }
    if (step === "goal" && editTarget === "action") {
      desiredActionRef.current?.focus();
    }
  }, [editTarget, returningFromPreview, step]);

  function clearSaveAnnouncementTimer(): void {
    if (saveAnnouncementTimerRef.current !== null) {
      window.clearTimeout(saveAnnouncementTimerRef.current);
      saveAnnouncementTimerRef.current = null;
    }
  }

  function beginSaveFeedback(): void {
    clearSaveAnnouncementTimer();
    setSaveAnnouncement("");
    setSaveStatus("saving");
  }

  function completeSaveFeedback(): void {
    clearSaveAnnouncementTimer();
    setSaveStatus("saved");
    saveAnnouncementTimerRef.current = window.setTimeout(() => {
      setSaveAnnouncement("已安全儲存在這台裝置");
      saveAnnouncementTimerRef.current = null;
    }, 800);
  }

  function failSaveFeedback(): void {
    clearSaveAnnouncementTimer();
    setSaveStatus("error");
    setSaveAnnouncement("儲存失敗，請確認裝置空間後再試。");
  }

  function persist(updated: LocalCase): void {
    const sequence = saveSequenceRef.current + 1;
    saveSequenceRef.current = sequence;
    beginSaveFeedback();
    void props
      .onAutosave(updated)
      .then(() => {
        if (
          mountedRef.current &&
          saveSequenceRef.current === sequence
        ) {
          completeSaveFeedback();
        }
      })
      .catch(() => {
        if (
          mountedRef.current &&
          saveSequenceRef.current === sequence
        ) {
          failSaveFeedback();
        }
      });
  }

  function patch(next: Partial<LocalCase>): void {
    const updated = {
      ...itemRef.current,
      ...next,
      updatedAt: new Date().toISOString(),
    };
    itemRef.current = updated;
    setItem(updated);
    persist(updated);
  }

  function patchDraftBound(next: Partial<LocalCase>): void {
    setConfirmed(false);
    patch(next);
  }

  function moveTo(nextStep: FlowStep): void {
    patch({ flowStep: nextStep });
    setStep(nextStep);
  }

  async function saveAndExit(next?: Partial<LocalCase>): Promise<void> {
    if (saveStatus === "saving") return;
    const updated = {
      ...itemRef.current,
      ...next,
      flowStep: next?.flowStep ?? step,
      updatedAt: new Date().toISOString(),
    };
    itemRef.current = updated;
    setItem(updated);
    const sequence = saveSequenceRef.current + 1;
    saveSequenceRef.current = sequence;
    beginSaveFeedback();
    try {
      await props.onAutosave(updated);
      if (!mountedRef.current || saveSequenceRef.current !== sequence) return;
      completeSaveFeedback();
      await props.onExit?.();
    } catch {
      if (mountedRef.current && saveSequenceRef.current === sequence) {
        failSaveFeedback();
      }
    }
  }

  function draftInput(current: LocalCase) {
    const redacted = buildDraftPreview(current);
    return {
      redacted,
      input: {
        channel: current.channel ?? "line",
        facts: redacted.text,
        questions: redacted.questions,
        goal: redacted.goal,
        action: redacted.desiredAction,
      },
    };
  }

  function generateLocally(): void {
    const current = itemRef.current;
    const { redacted, input } = draftInput(current);
    if (!confirmed || redacted.signals.length > 0) {
      return;
    }
    const drafts = composeLocalDrafts(input);
    setLocalDraftNotice(localDraftMessage);
    patch({
      redactedPreview: redacted.text,
      draftVariants: drafts,
      selectedDraft: "",
      flowStep: "drafts",
    });
    setStep("drafts");
  }

  function saveAndComplete(): void {
    const current = itemRef.current;
    const outcome = current.contactOutcome;
    if (
      !outcome ||
      !current.nextAction.trim() ||
      !current.followUpAt ||
      (outcome === "consensus" &&
        (!current.parentResponse.trim() || !current.agreement.trim())) ||
      (outcome === "referred" && !current.referralType) ||
      saveStatus === "saving"
    ) {
      return;
    }
    const completed = {
      ...current,
      parentResponse:
        outcome === "consensus" || outcome === "disagreed"
          ? current.parentResponse
          : "",
      agreement: outcome === "consensus" ? current.agreement : "",
      referralType: outcome === "referred" ? current.referralType : null,
      status: statusForOutcome(outcome),
      updatedAt: new Date().toISOString(),
    };
    itemRef.current = completed;
    setItem(completed);
    const sequence = saveSequenceRef.current + 1;
    saveSequenceRef.current = sequence;
    beginSaveFeedback();
    void props
      .onAutosave(completed)
      .then(() => {
        if (
          !mountedRef.current ||
          saveSequenceRef.current !== sequence
        ) {
          return;
        }
        completeSaveFeedback();
        return props.onComplete(completed);
      })
      .catch(() => {
        if (
          mountedRef.current &&
          saveSequenceRef.current === sequence
        ) {
          failSaveFeedback();
        }
      });
  }

  const saveMessage =
    saveStatus === "saving"
      ? "正在安全儲存…"
      : saveStatus === "saved"
        ? "已安全儲存在這台裝置"
        : saveStatus === "error"
          ? "儲存失敗，請確認裝置空間後再試。"
          : null;

  const saveFeedback = (
    <>
      {saveMessage ? (
        <p className={`save-status save-status-${saveStatus}`}>
          {saveMessage}
        </p>
      ) : null}
      <span
        className="visually-hidden"
        role={saveStatus === "error" ? "alert" : "status"}
        aria-live={saveStatus === "error" ? "assertive" : "polite"}
        aria-atomic="true"
      >
        {saveAnnouncement}
      </span>
    </>
  );

  if (step === "facts") {
    const hasFactLabel = factLabelPattern.test(item.observableFacts);
    const highRiskDetected = highRiskPattern.test(item.observableFacts);
    const highRiskActive = highRiskDeclared || highRiskDetected;

    return (
      <main className="screen flow-screen">
        <StepIndicator step="facts" />
        <h1>先把事情說清楚</h1>
        <label htmlFor="facts">可觀察事實</label>
        <p id="facts-guidance" className="field-help">
          只寫看見、聽見、時間或次數，不先判斷原因。例：本週三次早自習未帶閱讀紀錄。
        </p>
        <textarea
          id="facts"
          ref={factsInputRef}
          aria-describedby={
            hasFactLabel
              ? "facts-guidance facts-label-warning"
              : "facts-guidance"
          }
          value={item.observableFacts}
          onChange={(event) => {
            setFormalSupportStarted(false);
            patchDraftBound({ observableFacts: event.target.value });
          }}
        />
        {hasFactLabel ? (
          <p
            id="facts-label-warning"
            className="warning-message"
            role="status"
            aria-live="polite"
          >
            「很懶、故意、家長不管」可能是標籤或尚未確認的原因；可改寫成看見、聽見的行為。這是提醒，不會刪除或阻擋你的文字。
          </p>
        ) : null}
        <aside className="risk-boundary" aria-labelledby="risk-boundary-title">
          <h2 id="risk-boundary-title">高風險事件界線</h2>
          <p>
            涉及自傷、家暴或霸凌威脅時，不應只用一般親師草稿處理；請優先依學校既有危機處理與支持流程行動。
          </p>
          <label>
            <input
              type="checkbox"
              checked={highRiskDeclared}
              onChange={(event) => {
                setHighRiskDeclared(event.target.checked);
                setFormalSupportStarted(false);
              }}
            />
            我判斷這件事可能涉及立即安全風險
          </label>
        </aside>
        {highRiskActive ? (
          <section className="risk-gate" role="alert">
            <h2>先停止一般親師草稿流程</h2>
            <p>
              請先聯絡校內主管、輔導或其他指定窗口，依校內正式流程取得即時支持。關鍵詞提醒可能過度或不足，這不是法律判斷或心理診斷。
            </p>
            <label>
              <input
                type="checkbox"
                checked={formalSupportStarted}
                onChange={(event) =>
                  setFormalSupportStarted(event.target.checked)
                }
              />
              我已啟動校內正式支持流程，現在只要建立輔助紀錄
            </label>
            {formalSupportStarted ? (
              <p role="status">
                已確認正式支持流程；後續內容只作為輔助紀錄，不能取代校內處置。
              </p>
            ) : null}
          </section>
        ) : null}
        <details
          className="flow-details"
          open={identityExpanded}
          onToggle={(event) =>
            setIdentityExpanded(event.currentTarget.open)
          }
        >
          <summary>加入辨識資訊（選填）</summary>
          <div className="details-fields">
            <div className="field-label">
              <label htmlFor="student-name">學生姓名</label>
              <span>選填</span>
            </div>
            <input
              id="student-name"
              value={item.studentName}
              onChange={(event) =>
                patchDraftBound({ studentName: event.target.value })
              }
            />
            <label htmlFor="guardian-name">家長姓名（選填）</label>
            <input
              id="guardian-name"
              value={item.guardianName}
              onChange={(event) =>
                patchDraftBound({ guardianName: event.target.value })
              }
            />
          </div>
        </details>
        <details
          className="flow-details"
          open={reflectionExpanded}
          onToggle={(event) =>
            setReflectionExpanded(event.currentTarget.open)
          }
        >
          <summary>感受、推測與待確認事項（選填）</summary>
          <div className="details-fields">
            <div className="field-label">
              <label htmlFor="feelings">老師感受</label>
              <span>選填</span>
            </div>
            <p id="feelings-guidance" className="field-help">
              寫老師此刻的感受，不當作學生事實。例：我擔心他跟不上本週進度。
            </p>
            <textarea
              id="feelings"
              aria-describedby="feelings-guidance"
              value={item.teacherFeelings}
              onChange={(event) => patch({ teacherFeelings: event.target.value })}
            />
            <div className="field-label">
              <label htmlFor="hypotheses">目前推測</label>
              <span>選填</span>
            </div>
             <p id="hypotheses-guidance" className="field-help">
               這是尚未證實的可能原因，請保留查證空間，也不會加入任何溝通草稿。例：可能還不熟悉繳交方式。
            </p>
            <textarea
              id="hypotheses"
              aria-describedby="hypotheses-guidance"
              value={item.hypotheses}
              onChange={(event) => patch({ hypotheses: event.target.value })}
            />
            <div className="field-label">
              <label htmlFor="questions">待確認事項</label>
              <span>選填</span>
            </div>
            <p id="questions-guidance" className="field-help">
              寫下想向學生或家長確認的問題。例：想確認孩子在家是否也提到這件事。
            </p>
            <textarea
              id="questions"
              ref={questionsInputRef}
              aria-describedby="questions-guidance"
              value={item.questionsToConfirm}
              onChange={(event) =>
                patch({ questionsToConfirm: event.target.value })
              }
            />
           </div>
         </details>
        {saveFeedback}
        <FlowActions>
          <SaveHomeButton
            disabled={saveStatus === "saving"}
            onSave={() => void saveAndExit()}
          />
          <button
            className="button-primary"
            type="button"
            disabled={
              !item.observableFacts.trim() ||
              (highRiskActive && !formalSupportStarted)
            }
            onClick={() => {
              if (returningFromPreview) {
                setReturningFromPreview(false);
                setEditTarget(null);
                setConfirmed(false);
                moveTo("preview");
                return;
              }
              moveTo("goal");
            }}
          >
            {returningFromPreview ? "回到匿名預覽" : "下一步"}
          </button>
        </FlowActions>
      </main>
    );
  }

  if (step === "goal") {
    const channels: Array<[CommunicationChannel, string]> = [
      ["line", "LINE"],
      ["phone", "電話"],
      ["meeting", "面談"],
    ];

    return (
      <main className="screen flow-screen">
        <StepIndicator step="goal" />
        <h1>選擇方式與目標</h1>
        <section className="flow-card">
          <h2>1. 選擇溝通方式</h2>
          <fieldset>
            <legend>溝通方式</legend>
            {channels.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="channel"
                  checked={item.channel === value}
                  onChange={() => patchDraftBound({ channel: value })}
                />
                {label}
              </label>
            ))}
          </fieldset>
        </section>
        <section className="flow-card">
          <h2>2. 決定溝通目的</h2>
          <fieldset>
            <legend>溝通目的</legend>
            {(
              Object.entries(communicationGoalLabels) as Array<
                [CommunicationGoal, string]
              >
            ).map(([value, label]) => (
              <div className="option-row" key={value}>
                <label>
                  <input
                    type="radio"
                    name="communication-goal"
                    aria-describedby={`goal-${value}-guidance`}
                    checked={item.communicationGoal === value}
                    onChange={() =>
                      patchDraftBound({ communicationGoal: value })
                    }
                  />
                  {label}
                </label>
                <p
                  id={`goal-${value}-guidance`}
                  className="option-guidance"
                >
                  {communicationGoalGuidance[value]}
                </p>
              </div>
            ))}
          </fieldset>
        </section>
        <section className="flow-card">
          <h2>3. 標記事件分類</h2>
          <fieldset>
            <legend>事件分類</legend>
            {(
              Object.entries(categoryLabels) as Array<
                [EventCategory, string]
              >
            ).map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="event-category"
                  checked={item.category === value}
                  disabled={categoryLocked}
                  onChange={() => patch({ category: value })}
                />
                {label}
              </label>
            ))}
          </fieldset>
          {categoryLocked ? <p>事件分類同步後不可修改</p> : null}
        </section>
        <section className="flow-card">
          <h2>4. 寫下合作行動</h2>
          <label htmlFor="desired-action">希望形成的合作行動</label>
          <p id="desired-action-guidance" className="field-help">
            寫一個雙方都做得到的下一步。例：本週五前一起確認兩次閱讀紀錄。
          </p>
          <textarea
            id="desired-action"
            ref={desiredActionRef}
            aria-describedby="desired-action-guidance"
            value={item.desiredAction}
            onChange={(event) =>
              patchDraftBound({ desiredAction: event.target.value })
            }
          />
        </section>
        {saveFeedback}
        <FlowActions>
          <button
            className="button-tertiary"
            type="button"
            onClick={() => moveTo("facts")}
          >
            回到釐清事實
          </button>
          <SaveHomeButton
            disabled={saveStatus === "saving"}
            onSave={() => void saveAndExit()}
          />
          <button
            className="button-primary"
            type="button"
            disabled={
              !item.channel ||
              !item.communicationGoal ||
              !item.category ||
              !item.desiredAction.trim()
            }
            onClick={() => {
              setReturningFromPreview(false);
              setEditTarget(null);
              moveTo("preview");
            }}
          >
            {returningFromPreview ? "回到匿名預覽" : "下一步"}
          </button>
        </FlowActions>
      </main>
    );
  }

  if (step === "preview") {
    const result = buildDraftPreview(item);

      return (
        <main className="screen flow-screen preview-step">
          <StepIndicator step="preview" />
          <RedactionPreview
          sections={result.sections}
          confirmed={confirmed}
          blocked={result.signals.length > 0}
          disabledReason={
            result.signals.length > 0
              ? "請先移除偵測到的可辨識資訊，才能產生草稿。"
              : undefined
          }
          onConfirm={setConfirmed}
          onGenerate={generateLocally}
          showGenerateButton={false}
          onEditFacts={() => {
            setConfirmed(false);
            setReturningFromPreview(true);
            setEditTarget("facts");
            setStep("facts");
          }}
          onEditSection={(section) => {
            setConfirmed(false);
            setReturningFromPreview(true);
            setEditTarget(section);
            if (section === "facts" || section === "questions") {
              if (section === "questions") setReflectionExpanded(true);
              setStep("facts");
              return;
            }
            setStep("goal");
          }}
        />
        {saveFeedback}
        <FlowActions>
          <button
            className="button-tertiary"
            type="button"
            onClick={() => {
              setConfirmed(false);
              moveTo("goal");
            }}
          >
            回到方式與目標
          </button>
          <SaveHomeButton
            disabled={saveStatus === "saving"}
            onSave={() => void saveAndExit()}
          />
          <button
            className="button-primary"
            type="button"
            disabled={!confirmed || result.signals.length > 0}
            aria-describedby={
              result.signals.length > 0
                ? "redaction-disabled-reason"
                : undefined
            }
            onClick={generateLocally}
          >
            產生溝通草稿
          </button>
        </FlowActions>
      </main>
    );
  }

  if (step === "drafts") {
    return (
      <main className="screen flow-screen drafts-step">
        <StepIndicator step="drafts" />
        <DraftPicker
          drafts={item.draftVariants as DraftVariants}
          selected={item.selectedDraft}
          onSelect={(selectedDraft) => patch({ selectedDraft })}
        />
        {localDraftNotice ? (
          <p role="status">{localDraftNotice}</p>
        ) : null}
        {saveFeedback}
        <FlowActions>
          <button
            className="button-tertiary"
            type="button"
            onClick={() => {
              setConfirmed(false);
              moveTo("preview");
            }}
          >
            回到匿名預覽
          </button>
          <button
            className="button-secondary"
            type="button"
            disabled={!item.selectedDraft.trim() || saveStatus === "saving"}
            onClick={() =>
              void saveAndExit({ status: "ready", flowStep: "drafts" })
            }
          >
            暫存，稍後聯絡
          </button>
          <button
            className="button-primary"
            type="button"
            disabled={!item.selectedDraft.trim()}
            onClick={() => moveTo("follow-up")}
          >
            已聯絡，記錄結果
          </button>
        </FlowActions>
      </main>
    );
  }

  return (
    <main className="screen flow-screen follow-up-step">
      <StepIndicator step="follow-up" />
      <FollowUpForm
        contactOutcome={item.contactOutcome}
        referralType={item.referralType}
        parentResponse={item.parentResponse}
        agreement={item.agreement}
        nextAction={item.nextAction}
        followUpAt={item.followUpAt ?? ""}
        onContactOutcome={(contactOutcome) =>
          patch({
            contactOutcome,
            referralType:
              contactOutcome === "referred" ? item.referralType : null,
          })
        }
        onReferralType={(referralType) => patch({ referralType })}
        onParentResponse={(parentResponse) => patch({ parentResponse })}
        onAgreement={(agreement) => patch({ agreement })}
        onNextAction={(nextAction) => patchDraftBound({ nextAction })}
        onFollowUpAt={(date) =>
          patch({ followUpAt: date || null })
        }
      />
      {saveFeedback}
      <FlowActions>
        <button
          className="button-tertiary"
          type="button"
          onClick={() => moveTo("drafts")}
        >
          回到溝通草稿
        </button>
        <SaveHomeButton
          disabled={saveStatus === "saving"}
          onSave={() => void saveAndExit()}
        />
        <button
          className="button-primary"
          type="button"
          disabled={
            !item.contactOutcome ||
            !item.nextAction.trim() ||
            !item.followUpAt ||
            (item.contactOutcome === "consensus" &&
              (!item.parentResponse.trim() || !item.agreement.trim())) ||
            (item.contactOutcome === "referred" && !item.referralType) ||
            saveStatus === "saving"
          }
          onClick={saveAndComplete}
        >
          完成本次紀錄
        </button>
      </FlowActions>
    </main>
  );
}

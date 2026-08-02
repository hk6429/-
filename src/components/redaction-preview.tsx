"use client";

import type { SensitiveSignal } from "@/lib/security/redaction";

export type RedactionPreviewSection = {
  key: "facts" | "questions" | "goal" | "action";
  label: string;
  text: string;
  signals: SensitiveSignal[];
};

const signalLabels: Record<SensitiveSignal["kind"], string> = {
  phone: "電話號碼",
  email: "電子郵件",
  "class-seat": "班級座號",
  address: "地址",
};

function highlightedText(text: string, signals: SensitiveSignal[]) {
  if (!text) {
    return <span className="empty-preview">未填寫，不會加入草稿</span>;
  }

  const parts: Array<{ text: string; signal?: SensitiveSignal }> = [];
  let cursor = 0;
  while (cursor < text.length) {
    const next = signals
      .map((signal) => ({
        signal,
        index: text.indexOf(signal.value, cursor),
      }))
      .filter(({ index }) => index >= 0)
      .sort((left, right) => left.index - right.index)[0];

    if (!next) {
      parts.push({ text: text.slice(cursor) });
      break;
    }
    if (next.index > cursor) {
      parts.push({ text: text.slice(cursor, next.index) });
    }
    parts.push({ text: next.signal.value, signal: next.signal });
    cursor = next.index + next.signal.value.length;
  }

  return parts.map((part, index) =>
    part.signal ? (
      <mark
        key={`${part.signal.kind}-${index}`}
        data-signal-kind={part.signal.kind}
        title={`疑似${signalLabels[part.signal.kind]}`}
      >
        {part.text}
      </mark>
    ) : (
      <span key={`text-${index}`}>{part.text}</span>
    ),
  );
}

export function RedactionPreview(props: {
  sections: RedactionPreviewSection[];
  confirmed: boolean;
  blocked: boolean;
  disabledReason?: string;
  onConfirm: (value: boolean) => void;
  onGenerate: () => void;
  onEditFacts: () => void;
  onEditSection?: (section: RedactionPreviewSection["key"]) => void;
  showGenerateButton?: boolean;
}) {
  const signals = props.sections.flatMap((section) => section.signals);

  return (
    <section>
      <h2>確認匿名內容</h2>
      <p>以下四區是實際送入本機句型器的內容；「目前推測」不會進入草稿。</p>
      <div className="redaction-sections">
        {props.sections.map((section) => (
          <article key={section.key}>
            <div className="preview-section-header">
              <h3>{section.label}</h3>
              {props.onEditSection ? (
                <button
                  className="button-tertiary"
                  type="button"
                  onClick={() => props.onEditSection?.(section.key)}
                >
                  編輯{section.label}
                </button>
              ) : null}
            </div>
            <p className="preview">
              {highlightedText(section.text, section.signals)}
            </p>
          </article>
        ))}
      </div>
      {signals.length > 0 ? (
        <div className="sensitive-signals" role="alert">
          <strong>
            仍偵測到可辨識資訊，請返回修改後再繼續。
          </strong>
          <p>偵測類型與片段：</p>
          <ul>
            {signals.map((signal, index) => (
              <li key={`${signal.kind}-${signal.value}-${index}`}>
                {signalLabels[signal.kind]}：<mark>{signal.value}</mark>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <label>
        <input
          type="checkbox"
          checked={props.confirmed}
          onChange={(event) => props.onConfirm(event.target.checked)}
        />
        我已確認匿名內容
      </label>
      {props.blocked && props.disabledReason ? (
        <p id="redaction-disabled-reason">{props.disabledReason}</p>
      ) : null}
      {props.showGenerateButton !== false ? (
        <button
          type="button"
          disabled={!props.confirmed || props.blocked}
          aria-describedby={
            props.blocked && props.disabledReason
              ? "redaction-disabled-reason"
              : undefined
          }
          onClick={props.onGenerate}
        >
          產生溝通草稿
        </button>
      ) : null}
      {!props.onEditSection ? (
        <button type="button" onClick={props.onEditFacts}>
          返回修改事實
        </button>
      ) : null}
    </section>
  );
}

"use client";

import type {
  ContactOutcome,
  ReferralType,
} from "@/lib/domain/case";

const contactOutcomes: ContactOutcome[] = [
  "no_response",
  "disagreed",
  "consensus",
  "referred",
];

export function FollowUpForm(props: {
  contactOutcome: ContactOutcome | null;
  referralType: ReferralType | null;
  parentResponse: string;
  agreement: string;
  nextAction: string;
  followUpAt: string;
  onContactOutcome: (value: ContactOutcome | null) => void;
  onReferralType: (value: ReferralType | null) => void;
  onParentResponse: (value: string) => void;
  onAgreement: (value: string) => void;
  onNextAction: (value: string) => void;
  onFollowUpAt: (value: string) => void;
}) {
  const requiredBadge = (
    <span className="required-mark" aria-hidden="true">
      必填
    </span>
  );

  return (
    <section className="flow-card">
      <h2>記錄聯絡結果與追蹤</h2>
      <label className="field-label" htmlFor="contact-outcome">
        聯絡結果 {requiredBadge}
      </label>
      <select
        id="contact-outcome"
        aria-label="聯絡結果"
        value={props.contactOutcome ?? ""}
        onKeyDown={(event) => {
          if (
            event.key !== "ArrowDown" &&
            event.key !== "ArrowUp" &&
            event.key !== "Home" &&
            event.key !== "End"
          ) {
            return;
          }
          const currentIndex = props.contactOutcome
            ? contactOutcomes.indexOf(props.contactOutcome)
            : -1;
          const nextIndex =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? contactOutcomes.length - 1
                : event.key === "ArrowUp"
                  ? Math.max(0, currentIndex - 1)
                  : Math.min(contactOutcomes.length - 1, currentIndex + 1);
          event.preventDefault();
          props.onContactOutcome(contactOutcomes[nextIndex] ?? null);
        }}
        onChange={(event) =>
          props.onContactOutcome(
            (event.target.value || null) as ContactOutcome | null,
          )
        }
      >
        <option value="" disabled>
          請先選擇聯絡結果
        </option>
        <option value="no_response">未取得回應</option>
        <option value="disagreed">家長不同意／尚待確認</option>
        <option value="consensus">已形成共識</option>
        <option value="referred">已轉介校內支持</option>
      </select>
      {props.contactOutcome === "consensus" ? (
        <>
          <label className="field-label" htmlFor="parent-response">
            家長回應 {requiredBadge}
          </label>
          <textarea
            id="parent-response"
            aria-label="家長回應"
            required
            value={props.parentResponse}
            onChange={(event) => props.onParentResponse(event.target.value)}
          />
          <label className="field-label" htmlFor="agreement">
            雙方約定 {requiredBadge}
          </label>
          <textarea
            id="agreement"
            aria-label="雙方約定"
            required
            value={props.agreement}
            onChange={(event) => props.onAgreement(event.target.value)}
          />
        </>
      ) : null}
      {props.contactOutcome === "disagreed" ? (
        <>
          <label htmlFor="parent-response">目前情況（選填）</label>
          <textarea
            id="parent-response"
            value={props.parentResponse}
            onChange={(event) => props.onParentResponse(event.target.value)}
          />
        </>
      ) : null}
      {props.contactOutcome === "referred" ? (
        <>
          <label className="field-label" htmlFor="referral-type">
            匿名轉介類型 {requiredBadge}
          </label>
          <select
            id="referral-type"
            aria-label="匿名轉介類型"
            required
            value={props.referralType ?? ""}
            onChange={(event) =>
              props.onReferralType(
                (event.target.value || null) as ReferralType | null,
              )
            }
          >
            <option value="" disabled>
              請選擇校內支持類型
            </option>
            <option value="counseling">輔導支持</option>
            <option value="school_safety">校安支持</option>
            <option value="student_affairs">學務支持</option>
            <option value="other">其他校內支持</option>
          </select>
          <p className="field-help">
            只記錄匿名類型，不記承辦人或學生資料。轉介不等於完成，請確認承接並安排追蹤日期。
          </p>
        </>
      ) : null}
      {props.contactOutcome ? (
        <>
          <label className="field-label" htmlFor="next-action">
            老師下一步 {requiredBadge}
          </label>
          <textarea
            id="next-action"
            aria-label="老師下一步"
            required
            value={props.nextAction}
            onChange={(event) => props.onNextAction(event.target.value)}
          />
          <label className="field-label" htmlFor="follow-up-at">
            追蹤日期 {requiredBadge}
          </label>
          <input
            id="follow-up-at"
            aria-label="追蹤日期"
            type="date"
            required
            value={props.followUpAt}
            onChange={(event) => props.onFollowUpAt(event.target.value)}
          />
        </>
      ) : null}
    </section>
  );
}

export type CommunicationChannel = "line" | "phone" | "meeting";

export type CommunicationGoal =
  | "inform"
  | "understand"
  | "collaborate"
  | "confirm"
  | "other";

export type EventCategory =
  | "learning"
  | "behavior"
  | "attendance"
  | "peer"
  | "other";

export type FlowStep = "facts" | "goal" | "preview" | "drafts" | "follow-up";

export type ContactOutcome =
  | "no_response"
  | "disagreed"
  | "consensus"
  | "referred";

export type ReferralType =
  | "counseling"
  | "school_safety"
  | "student_affairs"
  | "other";

export type CaseStatus =
  | "draft"
  | "ready"
  | "contacted"
  | "observing"
  | "contact_again"
  | "referred"
  | "completed";

export type DraftVariants = {
  gentle: string;
  direct: string;
  collaborative: string;
  safetyNotes: string[];
};

export type LocalCase = {
  localId: string;
  cloudEventId: string | null;
  category: EventCategory | null;
  studentName: string;
  guardianName: string;
  studentAlias: string;
  observableFacts: string;
  teacherFeelings: string;
  hypotheses: string;
  questionsToConfirm: string;
  channel: CommunicationChannel | null;
  communicationGoal: CommunicationGoal | null;
  desiredAction: string;
  redactedPreview: string;
  draftVariants: DraftVariants | null;
  selectedDraft: string;
  flowStep: FlowStep;
  contactOutcome: ContactOutcome | null;
  referralType: ReferralType | null;
  parentResponse: string;
  agreement: string;
  nextAction: string;
  followUpAt: string | null;
  status: CaseStatus;
  createdAt: string;
  updatedAt: string;
};

const allowedTransitions: Record<CaseStatus, CaseStatus[]> = {
  draft: ["ready"],
  ready: ["contacted", "draft"],
  contacted: ["observing", "contact_again", "completed"],
  observing: ["contact_again", "referred", "completed"],
  contact_again: ["contacted", "referred", "completed"],
  referred: ["observing", "completed"],
  completed: ["observing"],
};

export function canTransition(from: CaseStatus, to: CaseStatus): boolean {
  return allowedTransitions[from].includes(to);
}

export function createEmptyCase(localId: string, now: string): LocalCase {
  return {
    localId,
    cloudEventId: null,
    category: null,
    studentName: "",
    guardianName: "",
    studentAlias: "",
    observableFacts: "",
    teacherFeelings: "",
    hypotheses: "",
    questionsToConfirm: "",
    channel: null,
    communicationGoal: null,
    desiredAction: "",
    redactedPreview: "",
    draftVariants: null,
    selectedDraft: "",
    flowStep: "facts",
    contactOutcome: null,
    referralType: null,
    parentResponse: "",
    agreement: "",
    nextAction: "",
    followUpAt: null,
    status: "draft",
    createdAt: now,
    updatedAt: now,
  };
}

export function sortDueCases<T extends { followUpAt: string | null }>(
  items: T[],
): T[] {
  return [...items].sort((left, right) =>
    (left.followUpAt ?? "9999").localeCompare(right.followUpAt ?? "9999"),
  );
}

export function groupCasesForHome<T extends LocalCase>(
  items: T[],
  today: string,
): {
  due: T[];
  upcoming: T[];
  drafts: T[];
  completed: T[];
} {
  const completed = items
    .filter(({ status }) => status === "completed")
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const active = items.filter(({ status }) => status !== "completed");
  const drafts = active
    .filter(
      ({ status, followUpAt }) =>
        status === "draft" || status === "ready" || followUpAt === null,
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const scheduled = active.filter(
    ({ status, followUpAt }) =>
      status !== "draft" && status !== "ready" && followUpAt !== null,
  );

  return {
    due: sortDueCases(
      scheduled.filter(
        ({ followUpAt }) => followUpAt !== null && followUpAt <= today,
      ),
    ),
    upcoming: sortDueCases(
      scheduled.filter(
        ({ followUpAt }) => followUpAt !== null && followUpAt > today,
      ),
    ),
    drafts,
    completed,
  };
}

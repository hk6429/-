import { describe, expect, it } from "vitest";

import {
  canTransition,
  createEmptyCase,
  groupCasesForHome,
  sortDueCases,
} from "@/lib/domain/case";

describe("communication case lifecycle", () => {
  it("creates an empty local draft", () => {
    const localCase = createEmptyCase(
      "local-1",
      "2026-07-29T00:00:00.000Z",
    );

    expect(localCase.status).toBe("draft");
    expect(localCase.studentAlias).toBe("");
    expect(localCase.cloudEventId).toBeNull();
    expect(localCase.category).toBeNull();
  });

  it("allows only valid lifecycle transitions", () => {
    expect(canTransition("draft", "completed")).toBe(false);
    expect(canTransition("draft", "ready")).toBe(true);
  });

  it("sorts follow-up cases by due time", () => {
    const cases = [
      { id: "future", followUpAt: "2026-08-02" },
      { id: "past", followUpAt: "2026-07-28" },
    ];

    expect(sortDueCases(cases).map(({ id }) => id)).toEqual(["past", "future"]);
  });

  it("groups home cases by urgency without treating drafts as due work", () => {
    const makeCase = (
      localId: string,
      status: ReturnType<typeof createEmptyCase>["status"],
      followUpAt: string | null,
      updatedAt = "2026-07-29T00:00:00.000Z",
    ) => ({
      ...createEmptyCase(localId, "2026-07-01T00:00:00.000Z"),
      status,
      followUpAt,
      updatedAt,
    });
    const grouped = groupCasesForHome(
      [
        makeCase("future", "observing", "2026-08-02"),
        makeCase("draft", "draft", null),
        makeCase("today", "contact_again", "2026-07-29"),
        makeCase("overdue", "referred", "2026-07-28"),
        makeCase("completed", "completed", "2026-07-20"),
        makeCase("ready", "ready", null, "2026-07-30T00:00:00.000Z"),
      ],
      "2026-07-29",
    );

    expect(grouped.due.map(({ localId }) => localId)).toEqual([
      "overdue",
      "today",
    ]);
    expect(grouped.upcoming.map(({ localId }) => localId)).toEqual(["future"]);
    expect(grouped.drafts.map(({ localId }) => localId)).toEqual([
      "ready",
      "draft",
    ]);
    expect(grouped.completed.map(({ localId }) => localId)).toEqual([
      "completed",
    ]);
  });

  it("starts a new case at facts with no invented contact result", () => {
    const localCase = createEmptyCase(
      "local-flow",
      "2026-07-29T00:00:00.000Z",
    );

    expect(localCase.flowStep).toBe("facts");
    expect(localCase.contactOutcome).toBeNull();
    expect(localCase.referralType).toBeNull();
  });
});

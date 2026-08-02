import { describe, expect, it } from "vitest";

import {
  buildRedactedPreview,
  findSensitiveSignals,
} from "@/lib/security/redaction";

describe("redaction", () => {
  it("replaces student and guardian names before producing a preview", () => {
    const result = buildRedactedPreview({
      text: "王小明與陳美華表示願意合作",
      studentName: "王小明",
      guardianName: "陳美華",
    });

    expect(result.text).toBe("學生 A與家長 A表示願意合作");
  });

  it.each([
    "0912-345-678",
    "student@example.com",
    "七年三班 12 號",
    "新竹市光復路一段 1 號",
  ])("finds a sensitive signal in %s", (value) => {
    expect(findSensitiveSignals(value).length).toBeGreaterThan(0);
  });

  it.each(["+886 912-345-678", "03-1234567"])(
    "classifies the Taiwan phone number %s as a phone",
    (value) => {
      expect(findSensitiveSignals(value)).toContainEqual({
        kind: "phone",
        value,
      });
    },
  );

  it("detects an address with spaces and a street structure", () => {
    const value = "新竹市光復路一段 1 號";

    expect(findSensitiveSignals(value)).toContainEqual({
      kind: "address",
      value,
    });
  });

  it("does not classify a city government announcement as an address", () => {
    expect(findSensitiveSignals("新竹市教育局公告")).not.toContainEqual(
      expect.objectContaining({ kind: "address" }),
    );
  });

  it("replaces overlapping names from longest to shortest", () => {
    const result = buildRedactedPreview({
      text: "王小明與王小都已到場",
      studentName: "王小",
      guardianName: "王小明",
    });

    expect(result.text).toBe("家長 A與學生 A都已到場");
  });

  it("uses the student alias when student and guardian names are identical", () => {
    const result = buildRedactedPreview({
      text: "王小明已回覆",
      studentName: "王小明",
      guardianName: "王小明",
    });

    expect(result.text).toBe("學生 A已回覆");
  });
});

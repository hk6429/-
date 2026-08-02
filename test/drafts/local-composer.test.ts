import { describe, expect, it } from "vitest";
import { composeLocalDrafts } from "@/lib/drafts/local-composer";

describe("local draft composer", () => {
  it("creates three editable variants without diagnosing anyone", () => {
    const result = composeLocalDrafts({
      channel: "line",
      facts: "學生 A連續兩天未交作業",
      goal: "了解目前遇到的困難",
      action: "一起確認本週完成方式",
    });

    expect(result.gentle).toContain("想和您一起了解");
    expect(result.direct).toContain("連續兩天未交作業");
    expect(result.collaborative).toContain("一起確認");
    expect(JSON.stringify(result)).not.toMatch(/懶惰|不負責任|疾病/);
  });

  it("does not duplicate verbs supplied by the teacher", () => {
    const result = composeLocalDrafts({
      channel: "line",
      facts: "  學生 A連續兩天未交作業  ",
      goal: "  了解目前遇到的困難  ",
      action: "  一起確認本週完成方式  ",
    });

    const source = JSON.stringify(result);
    expect(source).not.toContain("了解了解");
    expect(source).not.toContain("確認：一起確認");
    expect(source).not.toContain("  學生 A");
    expect(source).not.toContain("困難  ");
  });

  it("keeps purpose and action distinct while normalizing punctuation", () => {
    const result = composeLocalDrafts({
      channel: "line",
      facts: "學生 A連續兩天未交作業。",
      goal: "共同合作",
      action: "一起安排補交時間。",
    });

    const source = JSON.stringify(result);
    expect(source).not.toMatch(/一起共同合作|共同合作：|下一步的合作方式/);
    expect(source).not.toMatch(/。。|。，/);
    expect(result.gentle).toContain("一起安排補交時間");
    expect(result.direct).toContain("一起安排補交時間");
    expect(result.collaborative).toContain("一起安排補交時間");
  });

  it("adds the question to all variants as a neutral invitation", () => {
    const result = composeLocalDrafts({
      channel: "phone",
      facts: "學生 A最近兩次未完成作業",
      questions: "孩子在家開始寫作業時，有遇到什麼困難",
      goal: "了解原因",
      action: "一起確認一個可行的小步驟",
    });

    for (const draft of [
      result.gentle,
      result.direct,
      result.collaborative,
    ]) {
      expect(draft).toContain(
        "想請教您：孩子在家開始寫作業時，有遇到什麼困難？",
      );
    }
  });

  it.each([
    { facts: "   ", goal: "了解原因", action: "討論下一步" },
    { facts: "已連續兩天缺交", goal: "\n\t", action: "討論下一步" },
  ])("rejects drafts with blank required fields", (input) => {
    expect(() =>
      composeLocalDrafts({ channel: "line", ...input }),
    ).toThrow("草稿資料不完整");
  });

  it("omits the action sentence when there is no concrete next step", () => {
    const result = composeLocalDrafts({
      channel: "meeting",
      facts: "學生 A今天主動說明遇到困難",
      goal: "了解原因",
      action: " ",
    });

    expect(JSON.stringify(result)).not.toMatch(
      /下一步的合作方式|接下來建議|小步驟開始/,
    );
  });

  it.each([
    ["line", "您好，想和您說明一件孩子近期的情況。"],
    ["phone", "您好，謝謝您接聽電話。"],
    ["meeting", "您好，謝謝您今天撥空來談。"],
  ] as const)("uses the correct opening for %s", (channel, opening) => {
    const result = composeLocalDrafts({
      channel,
      facts: "作業尚未完成",
      goal: "了解目前狀況",
      action: "一起討論完成方式",
    });

    expect(result.gentle.startsWith(opening)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(
      /懶惰|不負責任|疾病|學校這邊|下一步的合作方式/,
    );
    expect(result.gentle).toMatch(/聽聽您在家的觀察/);
    expect(result.direct).toMatch(/請您補充在家的觀察/);
    expect(result.collaborative).toMatch(/聽聽您和孩子的想法/);
  });

  it.each([
    {
      goal: "告知近況",
      expected: [
        "想先讓您了解孩子最近的情況。",
        "這次聯絡是想讓您了解孩子最近的情況。",
        "想先和您分享孩子最近的情況。",
      ],
    },
    {
      goal: "了解原因",
      expected: [
        "想和您一起了解孩子目前的狀況。",
        "這次聯絡想了解孩子目前的狀況。",
        "希望能多了解孩子的想法。",
      ],
    },
    {
      goal: "共同合作",
      expected: [
        "希望和您一起找出適合孩子的做法。",
        "這次聯絡想和您一起找出可行的做法。",
        "希望和您一起決定一個可行的小步驟。",
      ],
    },
    {
      goal: "確認約定",
      expected: [
        "想和您確認彼此的約定。",
        "這次聯絡想確認彼此的約定。",
        "想和您一起確認接下來的約定。",
      ],
    },
    {
      goal: "其他",
      expected: [
        "想先和您說明這次聯絡的重點。",
        "這次聯絡想先說明需要一起確認的重點。",
        "想先和您說明這次聯絡的重點。",
      ],
    },
  ])("turns the $goal communication goal into natural complete sentences", ({
    goal,
    expected,
  }) => {
    const result = composeLocalDrafts({
      channel: "line",
      facts: "學生 A今天主動說明遇到困難",
      goal,
      action: "先約定一個可行的小步驟",
    });
    const variants = [
      result.gentle,
      result.direct,
      result.collaborative,
    ];

    variants.forEach((draft, index) => {
      expect(draft).toContain(expected[index]);
      expect(draft).not.toMatch(
        /一起告知近況|聯絡想告知近況|一起其他|聯絡想其他/,
      );
    });
  });
});

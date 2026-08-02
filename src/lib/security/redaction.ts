const patterns = [
  {
    kind: "phone",
    pattern: /(?:\+886[\s-]?9\d{2}|09\d{2})[-\s]?\d{3}[-\s]?\d{3}/g,
  },
  { kind: "phone", pattern: /0(?:2-\d{8}|[3-8]-\d{7,8})/g },
  {
    kind: "email",
    pattern: /\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    kind: "class-seat",
    pattern: /[七八九7-9]年[一二三四五六七八九十\d]+班\s*\d+\s*號/g,
  },
  {
    kind: "address",
    pattern:
      /[\u4e00-\u9fff]{2,}[市縣]\s*[\u4e00-\u9fff\d-]+(?:大道|路|街|段|巷|弄)[\u4e00-\u9fff\d\s\-之號]*/g,
  },
] as const;

export type SensitiveSignal = {
  kind: (typeof patterns)[number]["kind"];
  value: string;
};

type RedactionInput = {
  text: string;
  studentName: string;
  guardianName: string;
};

export function findSensitiveSignals(text: string): SensitiveSignal[] {
  return patterns.flatMap(({ kind, pattern }) =>
    Array.from(text.matchAll(pattern), (match) => ({
      kind,
      value: match[0],
    })),
  );
}

export function buildRedactedPreview({
  text,
  studentName,
  guardianName,
}: RedactionInput): { text: string; signals: SensitiveSignal[] } {
  const names = [
    { value: studentName.trim(), replacement: "學生 A" },
    { value: guardianName.trim(), replacement: "家長 A" },
  ]
    .filter(({ value }) => value.length > 0)
    .filter(
      (entry, index, entries) =>
        entries.findIndex(({ value }) => value === entry.value) === index,
    )
    .sort((left, right) => right.value.length - left.value.length);

  const redactedText = names.reduce(
    (currentText, { value, replacement }) =>
      currentText.split(value).join(replacement),
    text,
  );

  return {
    text: redactedText,
    signals: findSensitiveSignals(redactedText),
  };
}

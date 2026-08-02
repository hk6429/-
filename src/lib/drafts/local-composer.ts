import type {
  CommunicationChannel,
  DraftVariants,
} from "@/lib/domain/case";

function withoutTrailingPunctuation(value: string): string {
  return value.trim().replace(/[。！？!?，,；;：:\s]+$/u, "");
}

function statement(value: string): string {
  const content = withoutTrailingPunctuation(value);
  return content ? `${content}。` : "";
}

type DraftTone = "gentle" | "direct" | "collaborative";

const knownPurposeSentences: Record<
  "告知近況" | "了解原因" | "共同合作" | "確認約定" | "其他",
  Record<DraftTone, string>
> = {
  告知近況: {
    gentle: "想先讓您了解孩子最近的情況。",
    direct: "這次聯絡是想讓您了解孩子最近的情況。",
    collaborative: "想先和您分享孩子最近的情況。",
  },
  了解原因: {
    gentle: "想和您一起了解孩子目前的狀況。",
    direct: "這次聯絡想了解孩子目前的狀況。",
    collaborative: "希望能多了解孩子的想法。",
  },
  共同合作: {
    gentle: "希望和您一起找出適合孩子的做法。",
    direct: "這次聯絡想和您一起找出可行的做法。",
    collaborative: "希望和您一起決定一個可行的小步驟。",
  },
  確認約定: {
    gentle: "想和您確認彼此的約定。",
    direct: "這次聯絡想確認彼此的約定。",
    collaborative: "想和您一起確認接下來的約定。",
  },
  其他: {
    gentle: "想先和您說明這次聯絡的重點。",
    direct: "這次聯絡想先說明需要一起確認的重點。",
    collaborative: "想先和您說明這次聯絡的重點。",
  },
};

function purposeSentence(goal: string, tone: DraftTone): string {
  if (goal in knownPurposeSentences) {
    return knownPurposeSentences[
      goal as keyof typeof knownPurposeSentences
    ][tone];
  }
  return tone === "direct"
    ? `這次聯絡想${statement(goal)}`
    : `想和您一起${statement(goal)}`;
}

function actionSentence(action: string): string {
  return action
    ? `可以先從這個小步驟開始：${statement(action)}`
    : "";
}

function questionSentence(question: string): string {
  const content = withoutTrailingPunctuation(question);
  return content ? `想請教您：${content}？` : "";
}

export function composeLocalDrafts(input: {
  channel: CommunicationChannel;
  facts: string;
  questions?: string;
  goal: string;
  action: string;
}): DraftVariants {
  const facts = input.facts.trim();
  const questions = input.questions?.trim() ?? "";
  const goal = input.goal.trim();
  const action = input.action.trim();

  if (!facts || !goal) {
    throw new Error("草稿資料不完整");
  }

  const opening = {
    line: "您好，想和您說明一件孩子近期的情況。",
    phone: "您好，謝謝您接聽電話。",
    meeting: "您好，謝謝您今天撥空來談。",
  }[input.channel];

  return {
    gentle: `${opening}我觀察到：${statement(facts)}也想聽聽您在家的觀察。${questionSentence(questions)}${purposeSentence(goal, "gentle")}${actionSentence(action)}`,
    direct: `${opening}目前可確認的情況是：${statement(facts)}也請您補充在家的觀察。${questionSentence(questions)}${purposeSentence(goal, "direct")}${actionSentence(action)}`,
    collaborative: `${opening}想邀請您一起了解孩子最近的情況：${statement(facts)}也很想聽聽您和孩子的想法。${questionSentence(questions)}${purposeSentence(goal, "collaborative")}${actionSentence(action)}`,
    safetyNotes: ["請再次核對事實與稱謂後再傳送。"],
  };
}

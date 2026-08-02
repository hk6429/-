export const MIN_PASSWORD_LENGTH = 10;
export const MIN_DEVICE_PASSWORD_LENGTH = 12;

const COMMON_WEAK_FRAGMENTS = [
  "123456",
  "abcdef",
  "password",
  "qwerty",
  "letmein",
  "welcome",
  "iloveyou",
  "admin",
  "密碼",
];

export function normalizePassword(password: string): string {
  return password.trim();
}

export function isAcceptablePassword(password: string): boolean {
  return (
    normalizePassword(password).replace(/\s/gu, "").length >=
    MIN_PASSWORD_LENGTH
  );
}

function hasSequentialRun(value: string): boolean {
  for (let index = 0; index <= value.length - 4; index += 1) {
    const run = value.slice(index, index + 4);
    if (!/^[a-z0-9]{4}$/u.test(run)) {
      continue;
    }
    const codePoints = [...run].map((character) => character.codePointAt(0)!);
    const steps = codePoints.slice(1).map((current, stepIndex) => {
      return current - codePoints[stepIndex];
    });
    if (steps.every((step) => step === 1) || steps.every((step) => step === -1)) {
      return true;
    }
  }

  return false;
}

export function getDevicePasswordIssue(password: string): string | null {
  const compact = normalizePassword(password).replace(/\s/gu, "");
  const lower = compact.toLocaleLowerCase("en-US");
  const compactLength = [...compact].length;

  if (password.length > 0 && compactLength === 0) {
    return "不能只輸入空白。";
  }

  if (compactLength < MIN_DEVICE_PASSWORD_LENGTH) {
    return `目前只有 ${compactLength} 個非空白字元，還需要至少 ${MIN_DEVICE_PASSWORD_LENGTH - compactLength} 個。`;
  }

  if (/^\d+$/u.test(compact)) {
    return "不能全部使用數字。";
  }

  if (/^(.)\1+$/u.test(compact)) {
    return "不能只重複同一個字元。";
  }

  if (COMMON_WEAK_FRAGMENTS.some((fragment) => lower.includes(fragment))) {
    return "不能包含常見弱密語片段。";
  }

  if (hasSequentialRun(lower)) {
    return "不能包含連續遞增或遞減的字母或數字（例如 abcd、4321）。";
  }

  return null;
}

export function isAcceptableDevicePassword(password: string): boolean {
  return getDevicePasswordIssue(password) === null;
}

export function assertAcceptablePassword(
  password: string,
  errorMessage: string,
): string {
  if (!isAcceptablePassword(password)) {
    throw new Error(errorMessage);
  }

  return normalizePassword(password);
}

export function assertAcceptableDevicePassword(
  password: string,
  errorMessage: string,
): string {
  if (!isAcceptableDevicePassword(password)) {
    throw new Error(errorMessage);
  }

  return normalizePassword(password);
}

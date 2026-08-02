import { decryptJson, encryptJson } from "@/lib/security/crypto";
import type { LocalCase } from "@/lib/domain/case";
import { assertAcceptablePassword } from "@/lib/security/password";
import { z } from "zod";

export const MAX_BACKUP_SOURCE_BYTES = 5 * 1024 * 1024;
export const MAX_BACKUP_CASES = 1_000;

const boundedText = z.string().max(500_000);
const draftVariantsSchema = z
  .object({
    gentle: boundedText,
    direct: boundedText,
    collaborative: boundedText,
    safetyNotes: z.array(boundedText).max(100),
  })
  .strict();
const localCaseSchema: z.ZodType<LocalCase> = z
  .object({
    localId: z.string().min(1).max(128),
    cloudEventId: z.string().min(1).max(128).nullable(),
    category: z
      .enum(["learning", "behavior", "attendance", "peer", "other"])
      .nullable(),
    studentName: boundedText,
    guardianName: boundedText,
    studentAlias: boundedText,
    observableFacts: boundedText,
    teacherFeelings: boundedText,
    hypotheses: boundedText,
    questionsToConfirm: boundedText,
    channel: z.enum(["line", "phone", "meeting"]).nullable(),
    communicationGoal: z
      .enum(["inform", "understand", "collaborate", "confirm", "other"])
      .nullable(),
    desiredAction: boundedText,
    redactedPreview: boundedText,
    draftVariants: draftVariantsSchema.nullable(),
    selectedDraft: boundedText,
    flowStep: z
      .enum(["facts", "goal", "preview", "drafts", "follow-up"])
      .optional()
      .default("facts"),
    contactOutcome: z
      .enum(["no_response", "disagreed", "consensus", "referred"])
      .nullable()
      .optional()
      .default(null),
    referralType: z
      .enum(["counseling", "school_safety", "student_affairs", "other"])
      .nullable()
      .optional()
      .default(null),
    parentResponse: boundedText,
    agreement: boundedText,
    nextAction: boundedText,
    followUpAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .nullable(),
    status: z.enum([
      "draft",
      "ready",
      "contacted",
      "observing",
      "contact_again",
      "referred",
      "completed",
    ]),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();
const caseBackupPayloadSchema = z
  .object({
    payloadVersion: z.literal(1),
    cases: z.array(localCaseSchema).max(MAX_BACKUP_CASES),
  })
  .strict()
  .superRefine(({ cases }, context) => {
    const ids = new Set<string>();
    for (const item of cases) {
      if (ids.has(item.localId)) {
        context.addIssue({
          code: "custom",
          message: "duplicate localId",
          path: ["cases"],
        });
        return;
      }
      ids.add(item.localId);
    }
  });

const backupDocumentSchema = z
  .object({
    product: z.literal("parent-teacher-navigator"),
    backupVersion: z.literal(1),
    exportedAt: z.string().datetime(),
    envelope: z
      .object({
        version: z.literal(1),
        salt: z.string().min(1),
        iv: z.string().min(1),
        ciphertext: z.string().min(1),
      })
      .strict(),
  })
  .strict();

function validateBackupPassword(password: string): string {
  return assertAcceptablePassword(
    password,
    "備份檔密碼至少需要 10 個非空白字元",
  );
}

function hasAcceptableSourceSize(source: string): boolean {
  return (
    source.length <= MAX_BACKUP_SOURCE_BYTES &&
    new TextEncoder().encode(source).byteLength <= MAX_BACKUP_SOURCE_BYTES
  );
}

function containsPrototypeKey(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (Object.prototype.hasOwnProperty.call(value, "__proto__")) {
    return true;
  }

  return Object.values(value).some(containsPrototypeKey);
}

function parseBackupDocument(
  source: string,
): z.infer<typeof backupDocumentSchema> {
  if (!hasAcceptableSourceSize(source)) {
    throw new Error("備份格式不符");
  }

  try {
    const parsed: unknown = JSON.parse(source);

    if (containsPrototypeKey(parsed)) {
      throw new Error("Invalid backup document");
    }

    const result = backupDocumentSchema.safeParse(parsed);

    if (!result.success) {
      throw new Error("Invalid backup document");
    }

    return result.data;
  } catch {
    throw new Error("備份格式不符");
  }
}

export async function exportEncryptedBackup(
  value: unknown,
  password: string,
): Promise<string> {
  const normalizedPassword = validateBackupPassword(password);

  const source = JSON.stringify({
    product: "parent-teacher-navigator",
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    envelope: await encryptJson(value, normalizedPassword),
  });
  if (!hasAcceptableSourceSize(source)) {
    throw new Error("備份格式不符");
  }
  return source;
}

export async function importEncryptedBackup<T>(
  source: string,
  password: string,
  schema: z.ZodType<T>,
): Promise<T> {
  const normalizedPassword = validateBackupPassword(password);
  const parsed = parseBackupDocument(source);

  const decrypted = await decryptJson<unknown>(
    parsed.envelope,
    normalizedPassword,
  );
  const result = schema.safeParse(decrypted);

  if (!result.success) {
    throw new Error("備份格式不符");
  }

  return result.data;
}

export async function exportEncryptedCaseBackup(
  cases: LocalCase[],
  password: string,
): Promise<string> {
  const payload = caseBackupPayloadSchema.safeParse({
    payloadVersion: 1,
    cases,
  });
  if (!payload.success) {
    throw new Error("備份格式不符");
  }
  return exportEncryptedBackup(payload.data, password);
}

export async function importEncryptedCaseBackup(
  source: string,
  password: string,
): Promise<LocalCase[]> {
  const payload = await importEncryptedBackup(
    source,
    password,
    caseBackupPayloadSchema,
  );
  return payload.cases;
}

export function backupFilename(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `parent-teacher-navigator-backup-${year}-${month}-${day}.json`;
}

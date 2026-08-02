import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  backupFilename,
  exportEncryptedCaseBackup,
  exportEncryptedBackup,
  importEncryptedCaseBackup,
  importEncryptedBackup,
  MAX_BACKUP_CASES,
  MAX_BACKUP_SOURCE_BYTES,
} from "@/lib/storage/backup";
import { createEmptyCase } from "@/lib/domain/case";

const backupValueSchema = z.array(z.object({ secret: z.string() }).strict());

describe("encrypted backup", () => {
  it("round-trips a strict versioned LocalCase payload without plaintext", async () => {
    const item = createEmptyCase("case-backup-1", "2026-08-01T00:00:00.000Z");
    item.studentName = "王小明";
    item.observableFacts = "連續兩天未交作業";
    item.parentResponse = "家長願意協助";

    const backup = await exportEncryptedCaseBackup([item], "backup pass");

    expect(backup).not.toContain("王小明");
    expect(backup).not.toContain("連續兩天未交作業");
    expect(backup).not.toContain("家長願意協助");
    await expect(
      importEncryptedCaseBackup(backup, "backup pass"),
    ).resolves.toEqual([item]);
  });

  it("imports version-one cases created before flow tracking fields existed", async () => {
    const current = createEmptyCase("legacy-case", "2026-08-01T00:00:00.000Z");
    const legacy: Partial<typeof current> = { ...current };
    delete legacy.flowStep;
    delete legacy.contactOutcome;
    delete legacy.referralType;
    const source = await exportEncryptedBackup(
      { payloadVersion: 1, cases: [legacy] },
      "backup pass",
    );

    await expect(
      importEncryptedCaseBackup(source, "backup pass"),
    ).resolves.toEqual([
      expect.objectContaining({
        localId: "legacy-case",
        flowStep: "facts",
        contactOutcome: null,
        referralType: null,
      }),
    ]);
  });

  it("uses a date-only filename with no case data", () => {
    expect(backupFilename(new Date("2026-08-15T12:00:00.000Z"))).toBe(
      "parent-teacher-navigator-backup-2026-08-15.json",
    );
  });

  it("rejects duplicate localIds, excessive counts, and unknown case fields", async () => {
    const item = createEmptyCase("duplicate-case", "2026-08-01T00:00:00.000Z");
    await expect(
      exportEncryptedCaseBackup([item, item], "backup pass"),
    ).rejects.toThrow("備份格式不符");

    const duplicate = await exportEncryptedBackup(
      { payloadVersion: 1, cases: [item, item] },
      "backup pass",
    );
    await expect(
      importEncryptedCaseBackup(duplicate, "backup pass"),
    ).rejects.toThrow("備份格式不符");

    const excessive = await exportEncryptedBackup(
      {
        payloadVersion: 1,
        cases: Array.from({ length: MAX_BACKUP_CASES + 1 }, (_, index) => ({
          ...item,
          localId: `case-${index}`,
        })),
      },
      "backup pass",
    );
    await expect(
      importEncryptedCaseBackup(excessive, "backup pass"),
    ).rejects.toThrow("備份格式不符");

    const unknownField = await exportEncryptedBackup(
      {
        payloadVersion: 1,
        cases: [{ ...item, unexpected: true }],
      },
      "backup pass",
    );
    await expect(
      importEncryptedCaseBackup(unknownField, "backup pass"),
    ).rejects.toThrow("備份格式不符");
  });

  it("exports a versioned ciphertext-only document", async () => {
    const backup = await exportEncryptedBackup(
      [{ secret: "家庭狀況" }],
      "backup pass",
    );

    expect(backup).not.toContain("家庭狀況");
    expect(JSON.parse(backup)).toMatchObject({ backupVersion: 1 });
    await expect(
      importEncryptedBackup(backup, "backup pass", backupValueSchema),
    ).resolves.toEqual([{ secret: "家庭狀況" }]);
  });

  it("treats surrounding whitespace as the same backup password", async () => {
    const backup = await exportEncryptedBackup(
      [{ secret: "家庭狀況" }],
      "  backup password  ",
    );

    await expect(
      importEncryptedBackup(backup, "backup password", backupValueSchema),
    ).resolves.toEqual([{ secret: "家庭狀況" }]);

    const reverseBackup = await exportEncryptedBackup(
      [{ secret: "聯絡紀錄" }],
      "backup password",
    );

    await expect(
      importEncryptedBackup(
        reverseBackup,
        "  backup password  ",
        backupValueSchema,
      ),
    ).resolves.toEqual([{ secret: "聯絡紀錄" }]);
  });

  it.each(["", "   ", "shortpass", "12345 6789"])(
    "rejects an empty, whitespace-only, or short password",
    async (password) => {
      await expect(
        exportEncryptedBackup([{ secret: "家庭狀況" }], password),
      ).rejects.toThrow("備份檔密碼至少需要 10 個非空白字元");
      await expect(
        importEncryptedBackup("{}", password, backupValueSchema),
      ).rejects.toThrow("備份檔密碼至少需要 10 個非空白字元");
    },
  );

  it.each(["{", "null", "[]", "{}"])(
    "rejects malformed or structurally incomplete documents",
    async (source) => {
      await expect(
        importEncryptedBackup(source, "backup pass", backupValueSchema),
      ).rejects.toThrow("備份格式不符");
    },
  );

  it("rejects a source larger than the hard limit", async () => {
    const oversized = "x".repeat(MAX_BACKUP_SOURCE_BYTES + 1);

    await expect(
      importEncryptedBackup(oversized, "backup pass", backupValueSchema),
    ).rejects.toThrow("備份格式不符");
  });

  it.each([
    ["wrong product", { product: "another-product" }],
    ["wrong version", { backupVersion: 2 }],
    ["invalid export time", { exportedAt: "not-a-date" }],
    ["missing export time", { exportedAt: undefined }],
    ["invalid envelope", { envelope: null }],
  ])("rejects a document with %s", async (_label, change) => {
    const document = JSON.parse(
      await exportEncryptedBackup([{ secret: "家庭狀況" }], "backup pass"),
    ) as Record<string, unknown>;

    for (const [key, value] of Object.entries(change)) {
      if (value === undefined) {
        delete document[key];
      } else {
        document[key] = value;
      }
    }

    await expect(
      importEncryptedBackup(
        JSON.stringify(document),
        "backup pass",
        backupValueSchema,
      ),
    ).rejects.toThrow("備份格式不符");
  });

  it.each([',"unexpected":true}', ',"__proto__":{"polluted":true}}'])(
    "rejects unknown top-level keys",
    async (suffix) => {
      const source = await exportEncryptedBackup(
        [{ secret: "家庭狀況" }],
        "backup pass",
      );
      const sourceWithUnknownKey = `${source.slice(0, -1)}${suffix}`;

      await expect(
        importEncryptedBackup(
          sourceWithUnknownKey,
          "backup pass",
          backupValueSchema,
        ),
      ).rejects.toThrow("備份格式不符");
    },
  );

  it("rejects decrypted data that does not match the requested schema", async () => {
    const source = await exportEncryptedBackup(
      [{ secret: "家庭狀況", unexpected: true }],
      "backup pass",
    );

    await expect(
      importEncryptedBackup(source, "backup pass", backupValueSchema),
    ).rejects.toThrow("備份格式不符");
  });

  it("preserves the decryption error for a wrong password", async () => {
    const source = await exportEncryptedBackup(
      [{ secret: "家庭狀況" }],
      "backup pass",
    );

    await expect(
      importEncryptedBackup(source, "wrong backup", backupValueSchema),
    ).rejects.toThrow("無法解密資料");
  });
});

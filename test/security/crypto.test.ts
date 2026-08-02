import { describe, expect, it } from "vitest";
import {
  decryptJson,
  encryptJson,
  type EncryptedEnvelope,
} from "@/lib/security/crypto";

describe("encrypted envelopes", () => {
  it("round trips structured data without plaintext leakage", async () => {
    const envelope = await encryptJson(
      { student: "王小明" },
      "correct horse",
    );

    expect(JSON.stringify(envelope)).not.toContain("王小明");
    await expect(decryptJson(envelope, "correct horse")).resolves.toEqual({
      student: "王小明",
    });
  });

  it("rejects the wrong password without overwriting data", async () => {
    const envelope = await encryptJson({ value: 1 }, "right");

    await expect(decryptJson(envelope, "wrong")).rejects.toThrow("無法解密資料");
  });

  it("round trips payloads larger than 256 KiB without plaintext leakage", async () => {
    const value = {
      marker: "大型敏感資料",
      notes: "甲".repeat(256 * 1024),
    };

    const envelope = await encryptJson(value, "large payload password");

    expect(JSON.stringify(envelope)).not.toContain("大型敏感資料");
    await expect(
      decryptJson(envelope, "large payload password"),
    ).resolves.toEqual(value);
  });

  it.each([
    ["unsupported version", { version: 2 }],
    ["malformed salt", { salt: "AA==" }],
    ["malformed iv", { iv: "AA==" }],
    ["malformed ciphertext", { ciphertext: "" }],
  ])("rejects %s envelopes", async (_label, override) => {
    const envelope = await encryptJson({ value: 1 }, "right");
    const malformed = {
      ...envelope,
      ...override,
    } as unknown as EncryptedEnvelope;

    await expect(decryptJson(malformed, "right")).rejects.toThrow(
      "無法解密資料",
    );
  });
});

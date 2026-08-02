import { describe, expect, it } from "vitest";

import {
  assertAcceptableDevicePassword,
  assertAcceptablePassword,
  isAcceptableDevicePassword,
  normalizePassword,
} from "@/lib/security/password";

describe("password acceptance", () => {
  it.each([
    "1234567890",
    "908172635490",
    "111111111111",
    "abcdefghijklm",
    "passwordpassword",
  ])("rejects a weak device password: %s", (password) => {
    expect(isAcceptableDevicePassword(password)).toBe(false);
  });

  it.each(["", "          ", " 123456789 ", "12345 6789", "12345\u00a06789"])(
    "rejects fewer than twelve non-whitespace characters",
    (password) => {
      expect(isAcceptableDevicePassword(password)).toBe(false);
    },
  );

  it("normalizes surrounding whitespace into the same password identity", () => {
    const password = " 清晨橘子 河流月光 夜車玻璃 ";

    expect(isAcceptableDevicePassword(password)).toBe(true);
    expect(normalizePassword(password)).toBe("清晨橘子 河流月光 夜車玻璃");
    expect(assertAcceptableDevicePassword(password, "密語不符合規則")).toBe(
      "清晨橘子 河流月光 夜車玻璃",
    );
  });

  it("throws the supplied generic error for an unacceptable password", () => {
    expect(() => assertAcceptablePassword("          ", "密碼太短")).toThrow(
      "密碼太短",
    );
  });
});

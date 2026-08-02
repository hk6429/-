import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import nextConfig from "../next.config";
import { middleware } from "../src/middleware";

describe("security headers", () => {
  it("limits the app to same-origin runtime capabilities", async () => {
    expect(nextConfig.headers).toBeTypeOf("function");
    const rules = await nextConfig.headers!();
    const headers = new Map(
      rules.flatMap((rule) =>
        rule.headers.map(({ key, value }) => [key, value] as const),
      ),
    );

    expect(headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=()",
    );
  });

  it("emits a per-request nonce CSP without unsafe-inline scripts", () => {
    const response = middleware(new NextRequest("https://example.test/"));
    const csp = response.headers.get("Content-Security-Policy");

    expect(csp).toBeTruthy();
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toMatch(
      /script-src 'self' 'nonce-[A-Za-z0-9+\/=]+' 'strict-dynamic'/,
    );
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toContain("ai-gateway");
  });

  it("uses a fresh nonce per request", () => {
    const first = middleware(new NextRequest("https://example.test/"));
    const second = middleware(new NextRequest("https://example.test/"));
    expect(first.headers.get("Content-Security-Policy")).not.toBe(
      second.headers.get("Content-Security-Policy"),
    );
  });
});

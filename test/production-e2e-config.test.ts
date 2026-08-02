import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

describe("production E2E server", () => {
  it("runs the compiled app on an isolated port without deleting framework UI", async () => {
    const config = await readFile("playwright.config.ts", "utf8");
    const mobileSuite = await readFile("e2e/mobile.spec.ts", "utf8");

    expect(config).toContain("npm run build");
    expect(config).toContain("next start");
    expect(config).toMatch(/127\.0\.0\.1:\$\{e2ePort\}/);
    expect(config).not.toContain("npm run dev");
    expect(mobileSuite).not.toContain("nextjs-portal");
  });
});

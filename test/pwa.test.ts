import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

describe("PWA safety", () => {
  it("keeps API requests network-only", async () => {
    const worker = await readFile("public/sw.js", "utf8");

    expect(worker).toContain("url.pathname.startsWith(\"/api/\")");
    expect(worker).toContain("fetch(event.request)");
    expect(worker).not.toMatch(/caches\.(?:match|open)[\s\S]{0,300}\/api\//);
  });

  it("only caches successful same-origin GET responses", async () => {
    const worker = await readFile("public/sw.js", "utf8");

    expect(worker).toContain("url.origin !== self.location.origin");
    expect(worker).toContain('event.request.method !== "GET"');
    expect(worker).toContain(
      'response.ok && response.type === "basic"',
    );
  });

  it("cleans old cache versions and uses the network first for navigation", async () => {
    const worker = await readFile("public/sw.js", "utf8");
    const navigationBranch = worker.slice(
      worker.indexOf('event.request.mode === "navigate"'),
      worker.indexOf('caches.match(event.request)'),
    );

    expect(worker).toContain('key.startsWith("ptn-shell-")');
    expect(worker).toContain("caches.delete(key)");
    expect(navigationBranch.indexOf("fetch(event.request)")).toBeLessThan(
      navigationBranch.indexOf("caches.match(OFFLINE_URL)"),
    );
  });

  it("provides installable Traditional Chinese metadata", async () => {
    const manifest = JSON.parse(
      await readFile("public/manifest.webmanifest", "utf8"),
    ) as Record<string, unknown>;

    expect(manifest).toMatchObject({
      name: "親師導航員",
      start_url: "/",
      display: "standalone",
      lang: "zh-Hant-TW",
    });
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          src: "/icons/icon.svg",
          purpose: "any maskable",
        }),
      ]),
    );
  });

  it("keeps the service worker revalidation-safe on Cloudflare assets", async () => {
    const headers = await readFile("public/_headers", "utf8");

    expect(headers).toMatch(
      /\/sw\.js[\s\S]*Cache-Control:\s*no-cache, no-store, must-revalidate/,
    );
    expect(headers).toContain("Content-Security-Policy:");
    expect(headers).not.toContain("ai-gateway");
  });
});

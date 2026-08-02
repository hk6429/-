import { access, readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

async function exists(path: string) {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe("Cloudflare Free deployment configuration", () => {
  it("targets the OpenNext worker without paid resource bindings or secrets", async () => {
    const raw = await readFile("wrangler.jsonc", "utf8");
    const config = JSON.parse(raw) as Record<string, unknown>;

    expect(config).toMatchObject({
      name: "parent-teacher-navigator",
      main: "custom-worker.ts",
      compatibility_date: "2026-07-29",
      compatibility_flags: ["nodejs_compat"],
      assets: {
        directory: ".open-next/assets",
        binding: "ASSETS",
        run_worker_first: false,
      },
      keep_vars: true,
      vars: {
        DEPLOYMENT_PLATFORM: "cloudflare",
      },
    });
    expect(raw).not.toMatch(
      /DATABASE_URL|RATE_LIMIT_PEPPER|r2_buckets|queues|durable_objects|d1_databases|ai_gateway/i,
    );
  });

  it("uses only Cloudflare deployment scripts", async () => {
    const pkg = JSON.parse(await readFile("package.json", "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      scripts: Record<string, string>;
    };

    expect(pkg.dependencies["@opennextjs/cloudflare"]).toBeTruthy();
    expect(pkg.devDependencies.wrangler).toBeTruthy();
    expect(pkg.dependencies["@vercel/config"]).toBeUndefined();
    expect(pkg.scripts.build).toBe("node scripts/safe-build.mjs next");
    expect(pkg.scripts["cf:build"]).toBe(
      "node scripts/safe-build.mjs cloudflare",
    );
    expect(pkg.scripts["cf:dry-run"]).toBe(
      "node scripts/safe-build.mjs dry-run",
    );
    expect(pkg.scripts.preview).toBe("node scripts/safe-build.mjs preview");
    expect(pkg.scripts.deploy).toBe("node scripts/safe-build.mjs deploy");
    expect(await exists("vercel.ts")).toBe(false);
    expect(await exists("vercel.json")).toBe(false);
  });

  it("adds one native daily Cron to the OpenNext custom worker without paid bindings", async () => {
    const raw = await readFile("wrangler.jsonc", "utf8");
    const config = JSON.parse(raw) as {
      main?: string;
      triggers?: { crons?: string[] };
    };
    const customWorker = await readFile("custom-worker.ts", "utf8");

    expect(config.main).toBe("custom-worker.ts");
    expect(config.triggers?.crons).toEqual(["17 18 * * *"]);
    expect(customWorker).toMatch(
      /import handler from ["']\.\/\.open-next\/worker\.js["']/,
    );
    expect(customWorker).toContain("fetch: handler.fetch");
    expect(customWorker).toContain("async scheduled(event)");
    expect(customWorker).toContain("runScheduledRetention(event.scheduledTime");
    expect(raw).not.toMatch(
      /kv_namespaces|d1_databases|r2_buckets|queues|durable_objects|workflows|ai_gateway|vectorize|services/i,
    );
  });

  it("documents the thirty-day retention boundary and the Free Cron operation", async () => {
    const [readme, privacy, deployment] = await Promise.all([
      readFile("README.md", "utf8"),
      readFile("docs/privacy.md", "utf8"),
      readFile("docs/deployment-cloudflare.md", "utf8"),
    ]);

    expect(readme).toMatch(/完成滿 30 天.*自動刪除/);
    expect(privacy).toMatch(/只有.*completed.*滿 30 天.*刪除/);
    expect(privacy).toMatch(/非完成狀態.*不會.*自動刪除/);
    expect(deployment).toContain("custom-worker.ts");
    expect(deployment).toContain("17 18 * * *");
    expect(deployment).toContain("schema version 3");
    expect(deployment).toMatch(/不使用.*KV.*D1.*R2.*Queues.*Durable Objects/);
  });
});

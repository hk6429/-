import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runSafeDeployment } from "../scripts/safe-build-core.mjs";

const fixtures: string[] = [];

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ptn-safe-build-"));
  fixtures.push(root);
  return root;
}

async function exists(path: string) {
  return access(path).then(
    () => true,
    () => false,
  );
}

afterEach(async () => {
  await Promise.all(
    fixtures.splice(0).map((root) => rm(root, { force: true, recursive: true })),
  );
});

describe("Cloudflare deployment safety gate", () => {
  it("rejects a live concurrent process before running a child command", async () => {
    const root = await fixture();
    await writeFile(
      join(root, ".safe-build.lock"),
      JSON.stringify({
        pid: 41,
        startedAt: Date.now(),
        token: "other-process-token",
      }),
    );
    const calls: unknown[] = [];

    await expect(
      runSafeDeployment({
        mode: "cloudflare",
        root,
        pid: 99,
        isPidAlive: (pid) => pid === 41,
        runCommand: async (request) => {
          calls.push(request);
          return { stdout: "" };
        },
      }),
    ).rejects.toThrow("already running");
    expect(calls).toEqual([]);
  });

  it("blocks deployment before publish when a required secret is missing", async () => {
    const root = await fixture();
    const kinds: string[] = [];

    await expect(
      runSafeDeployment({
        mode: "deploy",
        root,
        pid: 99,
        isPidAlive: () => false,
        runCommand: async (request) => {
          kinds.push(request.kind);
          return {
            stdout:
              request.kind === "secret-preflight"
                ? JSON.stringify([{ name: "DATABASE_URL" }])
                : "",
          };
        },
      }),
    ).rejects.toThrow("RATE_LIMIT_PEPPER");
    expect(kinds).toEqual(["build", "secret-preflight"]);
    expect(kinds).not.toContain("deploy");
  });

  it.each(["preview", "deploy"] as const)(
    "scans build artifacts before %s can start",
    async (mode) => {
      const root = await fixture();
      const secret = "test-database-secret";
      await writeFile(join(root, ".env.local"), `DATABASE_URL=${secret}\n`);
      const kinds: string[] = [];

      await expect(
        runSafeDeployment({
          mode,
          root,
          pid: 99,
          isPidAlive: () => false,
          runCommand: async (request) => {
            kinds.push(request.kind);
            if (request.kind === "build") {
              await mkdir(join(root, ".open-next"), { recursive: true });
              await writeFile(join(root, ".open-next", "worker.js"), secret);
            }
            return { stdout: "[]" };
          },
        }),
      ).rejects.toThrow("contained a local secret");

      expect(kinds).toEqual(["build"]);
      expect(await exists(join(root, ".open-next"))).toBe(false);
      expect(await readFile(join(root, ".env.local"), "utf8")).toContain(
        secret,
      );
      expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
    },
  );

  it.each(["next", "cloudflare"] as const)(
    "removes stale dev artifacts before the first %s build",
    async (mode) => {
      const root = await fixture();
      const secret = "stale-sensitive-sentinel";
      const staleDevArtifact = join(
        root,
        ".next",
        "dev",
        "cache",
        "turbopack",
        "stale.sst",
      );
      const staleOpenNextArtifact = join(root, ".open-next", "old.txt");
      const dryRunOutput = join(root, "wrangler-dry-run");
      await mkdir(join(staleDevArtifact, ".."), { recursive: true });
      await writeFile(staleDevArtifact, secret);
      await mkdir(join(root, ".open-next"), { recursive: true });
      await writeFile(
        staleOpenNextArtifact,
        mode === "next" ? secret : "old OpenNext output",
      );
      await mkdir(dryRunOutput, { recursive: true });
      await writeFile(
        join(dryRunOutput, "old.txt"),
        mode === "next" ? secret : "old dry-run output",
      );
      await writeFile(join(root, ".env.local"), `PGPASSWORD=${secret}\n`);
      let buildStarted = false;

      await runSafeDeployment({
        mode,
        root,
        pid: 99,
        isPidAlive: () => false,
        dryRunOutput,
        runCommand: async () => {
          expect(await exists(staleDevArtifact)).toBe(false);
          expect(await exists(staleOpenNextArtifact)).toBe(mode === "next");
          expect(await exists(dryRunOutput)).toBe(mode === "next");
          buildStarted = true;
          await mkdir(join(root, ".next", "server"), { recursive: true });
          await writeFile(join(root, ".next", "server", "clean.js"), "clean");
          if (mode === "cloudflare") {
            await mkdir(join(root, ".open-next"), { recursive: true });
            await writeFile(join(root, ".open-next", "worker.js"), "clean");
          }
          return { stdout: "" };
        },
      });

      expect(buildStarted).toBe(true);
      if (mode === "next") {
        expect(await readFile(staleOpenNextArtifact, "utf8")).toBe(secret);
        expect(await readFile(join(dryRunOutput, "old.txt"), "utf8")).toBe(
          secret,
        );
      }
      expect(await exists(join(root, ".env.local"))).toBe(true);
      expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
    },
  );

  it("cleans only exact generated paths without touching source, env, lock, or neighbors", async () => {
    const root = await fixture();
    const dryRunOutput = join(root, "wrangler-dry-run");
    const sourcePath = join(root, "source.ts");
    const localEnv = join(root, ".env.local");
    const hiddenEnv = join(root, ".env.local.cloudflare-build-hidden");
    const lockPath = join(root, ".safe-build.lock");
    const neighbors = [
      join(root, ".next-source"),
      join(root, ".open-next-source"),
      `${dryRunOutput}-source`,
    ];
    await mkdir(join(root, ".next", "dev"), { recursive: true });
    await writeFile(join(root, ".next", "dev", "old.txt"), "old");
    await mkdir(join(root, ".open-next"), { recursive: true });
    await writeFile(join(root, ".open-next", "old.txt"), "old");
    await mkdir(dryRunOutput, { recursive: true });
    await writeFile(join(dryRunOutput, "old.txt"), "old");
    for (const neighbor of neighbors) {
      await mkdir(neighbor, { recursive: true });
      await writeFile(join(neighbor, "keep.txt"), "keep");
    }
    await writeFile(sourcePath, "export const keep = true;\n");
    await writeFile(localEnv, "PGPASSWORD=test-sensitive-sentinel\n");

    await runSafeDeployment({
      mode: "cloudflare",
      root,
      pid: 99,
      isPidAlive: () => false,
      dryRunOutput,
      runCommand: async () => {
        expect(await exists(join(root, ".next"))).toBe(false);
        expect(await exists(join(root, ".open-next"))).toBe(false);
        expect(await exists(dryRunOutput)).toBe(false);
        for (const neighbor of neighbors) {
          expect(await readFile(join(neighbor, "keep.txt"), "utf8")).toBe(
            "keep",
          );
        }
        expect(await readFile(sourcePath, "utf8")).toBe(
          "export const keep = true;\n",
        );
        expect(await exists(localEnv)).toBe(false);
        expect(await exists(hiddenEnv)).toBe(true);
        expect(await exists(lockPath)).toBe(true);
        return { stdout: "" };
      },
    });

    expect(await readFile(sourcePath, "utf8")).toBe(
      "export const keep = true;\n",
    );
    expect(await exists(localEnv)).toBe(true);
    expect(await exists(hiddenEnv)).toBe(false);
    expect(await exists(lockPath)).toBe(false);
  });

  it("rejects a dry-run cleanup path outside the exact allowlist", async () => {
    const root = await fixture();
    const sourcePath = join(root, "source.ts");
    const localEnv = join(root, ".env.local");
    await writeFile(sourcePath, "keep this source\n");
    await writeFile(localEnv, "PGPASSWORD=test-sensitive-sentinel\n");
    const calls: unknown[] = [];

    await expect(
      runSafeDeployment({
        mode: "cloudflare",
        root,
        pid: 99,
        isPidAlive: () => false,
        dryRunOutput: root,
        runCommand: async (request) => {
          calls.push(request);
          return { stdout: "" };
        },
      }),
    ).rejects.toThrow("Unsafe dry-run output path");

    expect(calls).toEqual([]);
    expect(await readFile(sourcePath, "utf8")).toBe("keep this source\n");
    expect(await exists(localEnv)).toBe(true);
    expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
  });

  it("preserves outer build state during a nested reentrant Next build", async () => {
    const root = await fixture();
    const lockPath = join(root, ".safe-build.lock");
    const token = "outer-build-lock-token";
    const outerState = join(root, ".next", "outer-state.txt");
    await mkdir(join(root, ".next"), { recursive: true });
    await writeFile(outerState, "keep for nested build");
    await writeFile(
      lockPath,
      JSON.stringify({ pid: 41, startedAt: Date.now(), token }),
    );

    await runSafeDeployment({
      mode: "next",
      root,
      environment: {
        PATH: process.env.PATH ?? "",
        PTN_SAFE_BUILD_LOCK_TOKEN: token,
      },
      runCommand: async () => {
        expect(await readFile(outerState, "utf8")).toBe(
          "keep for nested build",
        );
        return { stdout: "" };
      },
    });

    expect(await readFile(outerState, "utf8")).toBe("keep for nested build");
    expect(await exists(lockPath)).toBe(true);
  });

  it("restores the local environment and releases the lock after child failure", async () => {
    const root = await fixture();
    await writeFile(
      join(root, ".env.local"),
      "DATABASE_URL=test-database-secret\n",
    );

    await expect(
      runSafeDeployment({
        mode: "cloudflare",
        root,
        pid: 99,
        isPidAlive: () => false,
        runCommand: async () => {
          throw new Error("simulated child failure");
        },
      }),
    ).rejects.toThrow("simulated child failure");

    expect(await exists(join(root, ".env.local"))).toBe(true);
    expect(
      await exists(join(root, ".env.local.cloudflare-build-hidden")),
    ).toBe(false);
    expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
  });

  it("recovers a hidden-only local environment left by an interrupted process", async () => {
    const root = await fixture();
    const hidden = join(root, ".env.local.cloudflare-build-hidden");
    await writeFile(hidden, "DATABASE_URL=test-database-secret\n");

    await runSafeDeployment({
      mode: "cloudflare",
      root,
      pid: 99,
      isPidAlive: () => false,
      runCommand: async () => ({ stdout: "" }),
    });

    expect(await readFile(join(root, ".env.local"), "utf8")).toContain(
      "test-database-secret",
    );
    expect(await exists(hidden)).toBe(false);
    expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
  });

  it("fails closed when both local environment files exist", async () => {
    const root = await fixture();
    await writeFile(join(root, ".env.local"), "DATABASE_URL=local-secret\n");
    await writeFile(
      join(root, ".env.local.cloudflare-build-hidden"),
      "DATABASE_URL=hidden-secret\n",
    );
    const calls: unknown[] = [];

    await expect(
      runSafeDeployment({
        mode: "cloudflare",
        root,
        pid: 99,
        isPidAlive: () => false,
        runCommand: async (request) => {
          calls.push(request);
          return { stdout: "" };
        },
      }),
    ).rejects.toThrow("both .env.local and the hidden file exist");

    expect(calls).toEqual([]);
    expect(await exists(join(root, ".env.local"))).toBe(true);
    expect(
      await exists(join(root, ".env.local.cloudflare-build-hidden")),
    ).toBe(true);
    expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
  });

  it("releases the lock even when safe environment restoration must fail closed", async () => {
    const root = await fixture();
    const hidden = join(root, ".env.local.cloudflare-build-hidden");
    await writeFile(join(root, ".env.local"), "DATABASE_URL=original-secret\n");

    await expect(
      runSafeDeployment({
        mode: "cloudflare",
        root,
        pid: 99,
        isPidAlive: () => false,
        runCommand: async () => {
          await writeFile(
            join(root, ".env.local"),
            "DATABASE_URL=unexpected-secret\n",
          );
          return { stdout: "" };
        },
      }),
    ).rejects.toThrow("Refusing to overwrite .env.local");

    expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
    expect(await exists(hidden)).toBe(true);
    expect(await readFile(join(root, ".env.local"), "utf8")).toContain(
      "unexpected-secret",
    );
  });

  it("fails closed without changing a lock whose recorded process is dead", async () => {
    const root = await fixture();
    const lockPath = join(root, ".safe-build.lock");
    const stale = JSON.stringify({
      pid: 41,
      startedAt: Date.now() - 60_000,
      token: "stale-process-token",
    });
    await writeFile(lockPath, stale);
    const calls: unknown[] = [];

    await expect(
      runSafeDeployment({
        mode: "cloudflare",
        root,
        pid: 99,
        isPidAlive: () => false,
        runCommand: async (request) => {
          calls.push(request);
          return { stdout: "" };
        },
      }),
    ).rejects.toThrow("move the exact .safe-build.lock file aside");

    expect(calls).toEqual([]);
    expect(await readFile(lockPath, "utf8")).toBe(stale);
  });

  it("fails closed without changing an invalid lock", async () => {
    const root = await fixture();
    const lockPath = join(root, ".safe-build.lock");
    const invalid = "not valid lock metadata";
    await writeFile(lockPath, invalid);
    const calls: unknown[] = [];

    await expect(
      runSafeDeployment({
        mode: "cloudflare",
        root,
        pid: 99,
        isPidAlive: () => false,
        runCommand: async (request) => {
          calls.push(request);
          return { stdout: "" };
        },
      }),
    ).rejects.toThrow("move the exact .safe-build.lock file aside");

    expect(calls).toEqual([]);
    expect(await readFile(lockPath, "utf8")).toBe(invalid);
  });

  it("ignores legacy claim and takeover evidence when no current lock exists", async () => {
    const root = await fixture();
    const lockPath = join(root, ".safe-build.lock");
    const claimPath = `${lockPath}.claim-legacy-token`;
    const takeoverPath = `${lockPath}.takeover`;
    await writeFile(claimPath, "legacy claim evidence");
    await writeFile(takeoverPath, "legacy takeover evidence");
    const startedBy: number[] = [];

    await runSafeDeployment({
      mode: "cloudflare",
      root,
      pid: 99,
      isPidAlive: () => false,
      runCommand: async () => {
        startedBy.push(99);
        return { stdout: "" };
      },
    });

    expect(startedBy).toEqual([99]);
    expect(await exists(lockPath)).toBe(false);
    expect(await readFile(claimPath, "utf8")).toBe("legacy claim evidence");
    expect(await readFile(takeoverPath, "utf8")).toBe(
      "legacy takeover evidence",
    );
  });

  it.each(["SIGINT", "SIGTERM"] as const)(
    "restores the environment and lock after %s",
    async (signal) => {
      const root = await fixture();
      await writeFile(
        join(root, ".env.local"),
        "DATABASE_URL=test-database-secret\n",
      );
      let signalHandler: ((received: string) => void) | undefined;
      const terminated: string[] = [];

      await expect(
        runSafeDeployment({
          mode: "cloudflare",
          root,
          pid: 99,
          isPidAlive: () => false,
          installSignalHandlers: (handler) => {
            signalHandler = handler;
            return () => {
              signalHandler = undefined;
            };
          },
          terminateCommand: (received) => terminated.push(received),
          runCommand: async () => {
            signalHandler?.(signal);
            return { stdout: "" };
          },
        }),
      ).rejects.toThrow(signal);

      expect(terminated).toEqual([signal]);
      expect(await exists(join(root, ".env.local"))).toBe(true);
      expect(
        await exists(join(root, ".env.local.cloudflare-build-hidden")),
      ).toBe(false);
      expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
    },
  );

  it("does not start a child when interrupted before the first command", async () => {
    const root = await fixture();
    const calls: unknown[] = [];

    await expect(
      runSafeDeployment({
        mode: "cloudflare",
        root,
        pid: 99,
        isPidAlive: () => false,
        installSignalHandlers: (handler) => {
          handler("SIGTERM");
          return () => undefined;
        },
        runCommand: async (request) => {
          calls.push(request);
          return { stdout: "" };
        },
      }),
    ).rejects.toThrow("SIGTERM");

    expect(calls).toEqual([]);
    expect(await exists(join(root, ".safe-build.lock"))).toBe(false);
  });

  it("allows only the nested Next build to reuse the exact lock token", async () => {
    const root = await fixture();
    const lockPath = join(root, ".safe-build.lock");
    const token = "outer-build-lock-token";
    await writeFile(
      lockPath,
      JSON.stringify({ pid: 41, startedAt: Date.now(), token }),
    );
    const kinds: string[] = [];

    await runSafeDeployment({
      mode: "next",
      root,
      environment: {
        PATH: process.env.PATH ?? "",
        PTN_SAFE_BUILD_LOCK_TOKEN: token,
      },
      runCommand: async (request) => {
        kinds.push(request.kind);
        return { stdout: "" };
      },
    });

    expect(kinds).toEqual(["build"]);
    expect(await exists(lockPath)).toBe(true);
  });

  it("passes CI authentication only to secret preflight and direct deploy", async () => {
    const root = await fixture();
    const calls: Array<{
      kind: string;
      command: string;
      args: string[];
      env: Record<string, string | undefined>;
      capture: boolean;
    }> = [];

    await runSafeDeployment({
      mode: "deploy",
      root,
      environment: {
        PATH: process.env.PATH ?? "",
        CLOUDFLARE_API_TOKEN: "cloudflare-ci-token",
        CLOUDFLARE_ACCOUNT_ID: "cloudflare-account",
        DATABASE_URL: "must-not-reach-a-child",
      },
      pid: 99,
      isPidAlive: () => false,
      runCommand: async (request) => {
        calls.push(request);
        return {
          stdout:
            request.kind === "secret-preflight"
              ? JSON.stringify([
                  { name: "DATABASE_URL", type: "secret_text" },
                  { name: "RATE_LIMIT_PEPPER", type: "secret_text" },
                ])
              : "",
        };
      },
    });

    expect(calls.map(({ kind }) => kind)).toEqual([
      "build",
      "secret-preflight",
      "deploy",
    ]);
    expect(calls[0].env).not.toHaveProperty("CLOUDFLARE_API_TOKEN");
    expect(calls[0].env).not.toHaveProperty("CLOUDFLARE_ACCOUNT_ID");
    expect(calls[0].env).not.toHaveProperty("DATABASE_URL");
    for (const call of calls.slice(1)) {
      expect(call.env.CLOUDFLARE_API_TOKEN).toBe("cloudflare-ci-token");
      expect(call.env.CLOUDFLARE_ACCOUNT_ID).toBe("cloudflare-account");
      expect(call.env).not.toHaveProperty("DATABASE_URL");
      expect(call.command).toContain("node");
      expect(call.args[0]).toContain("wrangler");
    }
    expect(calls[1].capture).toBe(true);
    expect(calls[1].args.slice(1)).toEqual([
      "secret",
      "list",
      "--format",
      "json",
    ]);
    expect(calls[2].args.slice(1)).toEqual(["deploy"]);
  });
});

import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const REQUIRED_SECRETS = ["DATABASE_URL", "RATE_LIMIT_PEPPER"];
const DEFAULT_DRY_RUN_OUTPUT =
  "/tmp/parent-teacher-navigator-wrangler-dry-run";
const SENSITIVE_NAME =
  /^(?:DATABASE_URL(?:_UNPOOLED)?|PGPASSWORD|POSTGRES_(?:PASSWORD|PRISMA_URL|URL(?:_NON_POOLING|_NO_SSL)?)|VERCEL_OIDC_TOKEN|RATE_LIMIT_PEPPER)$/;

/**
 * @typedef {object} CommandRequest
 * @property {string} kind
 * @property {string} command
 * @property {string[]} args
 * @property {Record<string, string | undefined>} env
 * @property {boolean} capture
 */

async function pathExists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

function parseEnv(contents) {
  return Object.fromEntries(
    contents
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const name = line.slice(0, line.indexOf("="));
        const raw = line.slice(line.indexOf("=") + 1);
        const quote = raw.at(0);
        const value =
          (quote === '"' || quote === "'") && raw.at(-1) === quote
            ? raw.slice(1, -1)
            : raw;
        return [name, value];
      }),
  );
}

function sensitiveValues(contents, environment) {
  const fileValues = contents
    ? Object.entries(parseEnv(contents))
        .filter(([name]) => SENSITIVE_NAME.test(name))
        .map(([, value]) => value)
    : [];
  const processValues = Object.entries(environment)
    .filter(([name]) => SENSITIVE_NAME.test(name))
    .map(([, value]) => value);
  return [...new Set([...fileValues, ...processValues])].filter(
    (value) => typeof value === "string" && value.length >= 8,
  );
}

function baseEnvironment(environment) {
  const allowed = [
    "PATH",
    "HOME",
    "TMPDIR",
    "USER",
    "LOGNAME",
    "LANG",
    "LC_ALL",
    "SHELL",
    "TERM",
    "CI",
    "NO_COLOR",
    "FORCE_COLOR",
    "NEXT_PRIVATE_OUTPUT_TRACE_ROOT",
    "NEXT_PRIVATE_STANDALONE",
  ];
  return {
    ...Object.fromEntries(
      allowed
        .filter((name) => environment[name] !== undefined)
        .map((name) => [name, environment[name]]),
    ),
    DEPLOYMENT_PLATFORM: "cloudflare",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

function buildEnvironment(environment, lockToken) {
  return {
    ...baseEnvironment(environment),
    PTN_SAFE_BUILD_LOCK_TOKEN: lockToken,
  };
}

function deploymentEnvironment(environment) {
  const result = baseEnvironment(environment);
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
    if (environment[name] !== undefined) result[name] = environment[name];
  }
  return result;
}

async function directoryContainsValue(target, values) {
  if (!(await pathExists(target))) return false;
  const targetStat = await lstat(target);
  if (targetStat.isDirectory()) {
    for (const name of await readdir(target)) {
      if (await directoryContainsValue(join(target, name), values)) return true;
    }
    return false;
  }
  if (!targetStat.isFile()) return false;
  const contents = await readFile(target);
  return values.some((value) => contents.includes(Buffer.from(value)));
}

function generatedArtifactPaths(root, dryRunOutput, mode) {
  if (mode === "next") return [join(root, ".next")];
  return [join(root, ".next"), join(root, ".open-next"), dryRunOutput];
}

function assertSafeDryRunOutput(root, dryRunOutput) {
  if (
    dryRunOutput !== DEFAULT_DRY_RUN_OUTPUT &&
    dryRunOutput !== join(root, "wrangler-dry-run")
  ) {
    throw new Error("Unsafe dry-run output path.");
  }
}

async function removeGeneratedArtifacts(root, dryRunOutput, mode) {
  await Promise.all(
    generatedArtifactPaths(root, dryRunOutput, mode).map((target) =>
      rm(target, { force: true, recursive: true }),
    ),
  );
}

async function cleanBeforeProductionBuild({
  root,
  dryRunOutput,
  mode,
  ownsLock,
}) {
  if (!ownsLock) return;
  await removeGeneratedArtifacts(root, dryRunOutput, mode);
}

async function assertNoSecretLeak(root, dryRunOutput, values, mode) {
  if (values.length === 0) return;
  for (const target of generatedArtifactPaths(root, dryRunOutput, mode)) {
    if (await directoryContainsValue(target, values)) {
      await removeGeneratedArtifacts(root, dryRunOutput, mode);
      throw new Error(
        "Build stopped: a generated artifact contained a local secret.",
      );
    }
  }
}

function parseLock(contents) {
  try {
    const parsed = JSON.parse(contents);
    if (
      !Number.isInteger(parsed.pid) ||
      parsed.pid <= 0 ||
      typeof parsed.startedAt !== "number" ||
      typeof parsed.token !== "string" ||
      parsed.token.length < 8
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function acquireLock({
  lockPath,
  pid,
  now,
  token,
  isPidAlive,
  reentrantToken,
}) {
  if (reentrantToken) {
    const existing = parseLock(await readFile(lockPath, "utf8"));
    if (!existing || existing.token !== reentrantToken) {
      throw new Error("Refusing an invalid reentrant build lock.");
    }
    return { owned: false, token: existing.token };
  }

  try {
    const handle = await open(lockPath, "wx", 0o600);
    try {
      await handle.writeFile(
        JSON.stringify({ pid, startedAt: now(), token }),
        "utf8",
      );
    } finally {
      await handle.close();
    }
    return { owned: true, token };
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    let contents;
    try {
      contents = await readFile(lockPath, "utf8");
    } catch (readError) {
      if (readError?.code === "ENOENT") {
        throw new Error(
          "The safe-build lock changed during inspection; retry the command.",
        );
      }
      throw readError;
    }
    const existing = parseLock(contents);
    if (existing && isPidAlive(existing.pid)) {
      throw new Error("A safe build is already running in this worktree.");
    }
    throw new Error(
      "Safe build stopped for manual lock inspection. After confirming no safe build process is running, move the exact .safe-build.lock file aside, then retry.",
    );
  }
}

async function releaseLock(lockPath, lock) {
  if (!lock.owned || !(await pathExists(lockPath))) return;
  const existing = parseLock(await readFile(lockPath, "utf8"));
  if (existing?.token === lock.token) await rm(lockPath, { force: true });
}

function requiredSecretNames(stdout) {
  let entries;
  try {
    entries = JSON.parse(stdout);
  } catch {
    throw new Error("Cloudflare secret preflight returned invalid JSON.");
  }
  if (!Array.isArray(entries)) {
    throw new Error("Cloudflare secret preflight returned an invalid shape.");
  }
  const names = new Set(
    entries
      .map((entry) => entry?.name)
      .filter((name) => typeof name === "string"),
  );
  const missing = REQUIRED_SECRETS.filter((name) => !names.has(name));
  if (missing.length > 0) {
    throw new Error(
      `Missing required Cloudflare Worker secrets: ${missing.join(", ")}.`,
    );
  }
}

/**
 * @param {object} options
 * @param {string} options.mode
 * @param {string} options.root
 * @param {Record<string, string | undefined>} [options.environment]
 * @param {number} [options.pid]
 * @param {() => number} [options.now]
 * @param {() => string} [options.createToken]
 * @param {(pid: number) => boolean} [options.isPidAlive]
 * @param {(request: CommandRequest) => Promise<{stdout: string}>} options.runCommand
 * @param {(signal: string) => void} [options.terminateCommand]
 * @param {(handler: (signal: string) => void) => () => void} [options.installSignalHandlers]
 * @param {string} [options.dryRunOutput]
 */
export async function runSafeDeployment({
  mode,
  root,
  environment = process.env,
  pid = process.pid,
  now = Date.now,
  createToken = randomUUID,
  isPidAlive = (targetPid) => {
    try {
      process.kill(targetPid, 0);
      return true;
    } catch (error) {
      return error?.code === "EPERM";
    }
  },
  runCommand,
  terminateCommand = () => undefined,
  installSignalHandlers = () => () => undefined,
  dryRunOutput = DEFAULT_DRY_RUN_OUTPUT,
}) {
  if (!["next", "cloudflare", "dry-run", "preview", "deploy"].includes(mode)) {
    throw new Error(`Unsupported safe-build mode: ${mode}.`);
  }
  assertSafeDryRunOutput(root, dryRunOutput);

  const lockPath = join(root, ".safe-build.lock");
  const localEnv = join(root, ".env.local");
  const hiddenEnv = join(root, ".env.local.cloudflare-build-hidden");
  const reentrantToken = environment.PTN_SAFE_BUILD_LOCK_TOKEN;
  const lock = await acquireLock({
    lockPath,
    pid,
    now,
    token: createToken(),
    isPidAlive,
    reentrantToken,
  });

  let ownsHiddenEnv = false;
  let fileContents = "";
  let interruptedSignal = null;
  const uninstallSignals = installSignalHandlers((signal) => {
    interruptedSignal = signal;
    terminateCommand(signal);
  });

  const ensureNotInterrupted = () => {
    if (interruptedSignal) {
      throw new Error(`Safe build interrupted by ${interruptedSignal}.`);
    }
  };
  const execute = async (request) => {
    ensureNotInterrupted();
    try {
      const result = await runCommand(request);
      ensureNotInterrupted();
      return result;
    } catch (error) {
      ensureNotInterrupted();
      throw error;
    }
  };

  try {
    if (!lock.owned) {
      if (mode !== "next") {
        throw new Error("Only the nested Next build may reuse the lock.");
      }
    } else {
      const hasLocal = await pathExists(localEnv);
      const hasHidden = await pathExists(hiddenEnv);
      if (hasLocal && hasHidden) {
        throw new Error(
          "Refusing to build: both .env.local and the hidden file exist.",
        );
      }
      if (!hasLocal && hasHidden) await rename(hiddenEnv, localEnv);
      if (await pathExists(localEnv)) {
        fileContents = await readFile(localEnv, "utf8");
        await rename(localEnv, hiddenEnv);
        ownsHiddenEnv = true;
      }
    }

    await cleanBeforeProductionBuild({
      root,
      dryRunOutput,
      mode,
      ownsLock: lock.owned,
    });

    const values = sensitiveValues(fileContents, environment);
    const buildEnv = buildEnvironment(environment, lock.token);
    const deployEnv = deploymentEnvironment(environment);
    const nextBin = join(root, "node_modules/next/dist/bin/next");
    const openNextCli = join(
      root,
      "node_modules/@opennextjs/cloudflare/dist/cli/index.js",
    );
    const wranglerCli = join(root, "node_modules/wrangler/bin/wrangler.js");

    if (mode === "next") {
      await execute({
        kind: "build",
        command: process.execPath,
        args: [nextBin, "build"],
        env: buildEnv,
        capture: false,
      });
      await assertNoSecretLeak(root, dryRunOutput, values, mode);
      return;
    }

    await execute({
      kind: "build",
      command: process.execPath,
      args: [openNextCli, "build"],
      env: buildEnv,
      capture: false,
    });
    await assertNoSecretLeak(root, dryRunOutput, values, mode);

    if (mode === "cloudflare") return;

    if (mode === "preview") {
      await execute({
        kind: "preview",
        command: process.execPath,
        args: [openNextCli, "preview", "--port", "8799"],
        env: buildEnv,
        capture: false,
      });
      return;
    }

    if (mode === "dry-run") {
      await rm(dryRunOutput, { force: true, recursive: true });
      await mkdir(dryRunOutput, { recursive: true });
      await execute({
        kind: "dry-run",
        command: process.execPath,
        args: [
          wranglerCli,
          "deploy",
          "--dry-run",
          "--outdir",
          dryRunOutput,
        ],
        env: buildEnv,
        capture: false,
      });
      await assertNoSecretLeak(root, dryRunOutput, values, mode);
      return;
    }

    const preflight = await execute({
      kind: "secret-preflight",
      command: process.execPath,
      args: [wranglerCli, "secret", "list", "--format", "json"],
      env: deployEnv,
      capture: true,
    });
    requiredSecretNames(preflight.stdout);
    await execute({
      kind: "deploy",
      command: process.execPath,
      args: [wranglerCli, "deploy"],
      env: deployEnv,
      capture: false,
    });
  } catch (error) {
    const values = sensitiveValues(fileContents, environment);
    if (values.length > 0) {
      const leaked = await Promise.all(
        generatedArtifactPaths(root, dryRunOutput, mode).map((target) =>
          directoryContainsValue(target, values),
        ),
      );
      if (leaked.some(Boolean)) {
        await removeGeneratedArtifacts(root, dryRunOutput, mode);
      }
    }
    throw error;
  } finally {
    let cleanupError = null;
    try {
      uninstallSignals();
      if (ownsHiddenEnv && (await pathExists(hiddenEnv))) {
        if (await pathExists(localEnv)) {
          throw new Error(
            "Refusing to overwrite .env.local while restoring the hidden file.",
          );
        }
        await rename(hiddenEnv, localEnv);
      }
    } catch (error) {
      cleanupError = error;
    }
    try {
      await releaseLock(lockPath, lock);
    } catch (error) {
      cleanupError ??= error;
    }
    if (cleanupError) throw cleanupError;
  }
}

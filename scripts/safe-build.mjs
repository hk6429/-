import { spawn } from "node:child_process";
import { resolve } from "node:path";

import { runSafeDeployment } from "./safe-build-core.mjs";

const root = resolve(import.meta.dirname, "..");
let activeChild = null;

function runCommand({ command, args, env, capture }) {
  return new Promise((resolveCommand, rejectCommand) => {
    const child = spawn(command, args, {
      cwd: root,
      detached: process.platform !== "win32",
      env,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    activeChild = child;
    let stdout = "";

    if (capture) {
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.resume();
    }
    child.once("error", rejectCommand);
    child.once("close", (code, signal) => {
      activeChild = null;
      if (code === 0) {
        resolveCommand({ stdout });
      } else {
        rejectCommand(
          new Error(
            signal
              ? `Child command stopped by ${signal}.`
              : `Child command failed with exit code ${code ?? 1}.`,
          ),
        );
      }
    });
  });
}

function terminateCommand(signal) {
  if (!activeChild?.pid) return;
  try {
    if (process.platform === "win32") {
      activeChild.kill(signal);
    } else {
      process.kill(-activeChild.pid, signal);
    }
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

function installSignalHandlers(handler) {
  const onInterrupt = () => handler("SIGINT");
  const onTerminate = () => handler("SIGTERM");
  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onTerminate);
  return () => {
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
  };
}

const mode = process.argv[2];
try {
  await runSafeDeployment({
    mode,
    root,
    runCommand,
    terminateCommand,
    installSignalHandlers,
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : "Safe build failed.");
  process.exitCode =
    error instanceof Error && error.message.includes("SIGINT")
      ? 130
      : error instanceof Error && error.message.includes("SIGTERM")
        ? 143
        : 1;
}

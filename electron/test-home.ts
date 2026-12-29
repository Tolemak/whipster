import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REMOVAL = { recursive: true, force: true, maxRetries: 12, retryDelay: 100 } as const;
const GIT_CALL_MS = 60_000;
const INIT_TRIES = 3;

export const GIT_SETUP_MS = (INIT_TRIES + 2) * GIT_CALL_MS;

export const PRIVATE_MODE = process.platform === "win32" ? 0o666 : 0o700;

export const makeHome = (name: string): string => mkdtempSync(join(tmpdir(), `whipster-${name}-`));

export const removeHome = (home: string): Promise<void> => rm(home, REMOVAL);

export const removeNow = (path: string): void => rmSync(path, REMOVAL);

export function gitIn(cwd: string, args: readonly string[], tries = args[0] === "init" ? INIT_TRIES : 1): string {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      timeout: GIT_CALL_MS,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  } catch (error) {
    if (tries > 1 && (error as NodeJS.ErrnoException).code === "ETIMEDOUT") {
      return gitIn(cwd, args, tries - 1);
    }
    throw error;
  }
}

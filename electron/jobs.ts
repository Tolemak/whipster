import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { asObject, asString } from "../src/core/json.ts";
import { briefOf, defaultCommand, ownCommand, retryOf, type Job, type Runners } from "../src/core/runners.ts";

const OUTPUT_LIMIT = 200_000;
const TAIL = 3000;
const ROUNDS = 2;
const GIT_LIMIT_MS = 60_000;
const IS_WINDOWS = process.platform === "win32";

export interface JobOptions {
  readonly folder: string;
  readonly runners: Runners;
  readonly timeoutMs: number;
}

interface Outcome {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

interface Result {
  readonly ok: boolean;
  readonly report: string;
}

export type Finish = (ok: boolean, report: string) => void;

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) {
    return;
  }
  if (IS_WINDOWS) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill();
  }
}

function environment(temp?: string): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => !/^(?:CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID|CODEX_THREAD_ID)/u.test(name));
  const own = temp === undefined ? {} : { TEMP: temp, TMP: temp, TMPDIR: temp };
  return { ...Object.fromEntries(kept), ...own, WHIPSTER_RUN: "1" };
}

function execute(
  command: string | readonly string[],
  cwd: string,
  input: string,
  signal: AbortSignal,
  temp?: string,
): Promise<Outcome> {
  return new Promise((resolve) => {
    const options = { cwd, env: environment(temp), windowsHide: true, detached: !IS_WINDOWS };
    const child =
      typeof command === "string"
        ? spawn(command, { ...options, shell: true })
        : spawn(command[0] ?? "", command.slice(1), options);
    let stdout = "";
    let stderr = "";
    const stop = () => killTree(child);
    const end = (ok: boolean, problem = "") => {
      signal.removeEventListener("abort", stop);
      resolve({ ok, stdout, stderr: problem || stderr });
    };
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8").on("data", (part: string) => {
      stdout = (stdout + part).slice(-OUTPUT_LIMIT);
    });
    child.stderr.setEncoding("utf8").on("data", (part: string) => {
      stderr = (stderr + part).slice(-TAIL);
    });
    child.on("error", (error) => end(false, error.message));
    child.on("close", (code) => end(code === 0));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

function reportFrom({ stdout, stderr }: Outcome, fields: readonly string[] = []): string {
  const printed = stdout.trim() || stderr.trim();
  if (fields.length === 0) {
    return printed;
  }
  try {
    const summary = asObject(JSON.parse(stdout));
    const path = fields.map((field) => asString(summary[field])).find((value) => value !== "") ?? "";
    return readFileSync(path, "utf8").trim() || printed;
  } catch {
    return printed;
  }
}

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const { ok, stdout, stderr } = await execute(["git", "-C", cwd, ...args], cwd, "", AbortSignal.timeout(GIT_LIMIT_MS));
  if (!ok) {
    throw new Error(stderr.trim());
  }
  return stdout.trim();
}

async function change(job: Job, options: JobOptions, run: string, brief: string, signal: AbortSignal, temp: string): Promise<Result> {
  const root = await git(job.cwd, ["rev-parse", "--show-toplevel"]);
  const inside = await git(job.cwd, ["rev-parse", "--show-prefix"]);
  const copy = join(options.folder, run);
  await git(root, ["worktree", "add", "--detach", copy, "HEAD"]);
  const cwd = join(copy, inside);

  const attempt = async (round: number, text: string): Promise<Result> => {
    writeFileSync(brief, text);
    const outcome = await execute(defaultCommand(job, brief), cwd, text, signal, temp);
    const report = reportFrom(outcome);
    if (!outcome.ok || signal.aborted) {
      return { ok: false, report };
    }
    const check = await execute(job.check, cwd, "", signal, temp);
    const tail = `${check.stdout}\n${check.stderr}`.trim().slice(-TAIL);
    if (!check.ok && !signal.aborted && round < ROUNDS) {
      return attempt(round + 1, retryOf(job, tail));
    }
    const verdict = check.ok ? "passed" : `failed:\n${tail}`;
    return { ok: check.ok, report: `${report}\n\nCheck "${job.check}", attempt ${round}: ${verdict}` };
  };

  const result = await attempt(1, briefOf(job));
  const changed = await git(copy, ["status", "--short", "--untracked-files=all"]);
  if (changed === "") {
    await git(root, ["worktree", "remove", copy]).catch(() => "");
    return { ...result, report: `${result.report}\n\nNo files were changed.` };
  }
  const note = `The changes are not committed. They are in a separate worktree: ${copy}\nReview them there before you bring them over.`;
  return { ...result, report: `${result.report}\n\n${note}\n${changed}` };
}

async function perform(job: Job, options: JobOptions, signal: AbortSignal): Promise<Result> {
  const run = `whipster-${randomBytes(4).toString("hex")}`;
  const brief = join(options.folder, `${run}.md`);
  const temp = join(options.folder, `${run}-temp`);
  const text = briefOf(job);
  mkdirSync(temp, { recursive: true });
  writeFileSync(brief, text, { mode: 0o600 });
  try {
    const own = options.runners[job.client];
    if (own !== undefined) {
      const outcome = await execute(ownCommand(own, job, brief, run), job.cwd, "", signal);
      return { ok: outcome.ok, report: reportFrom(outcome, own.report) };
    }
    if (job.check !== "") {
      return await change(job, options, run, brief, signal, temp);
    }
    const outcome = await execute(defaultCommand(job, brief), job.cwd, text, signal, temp);
    return { ok: outcome.ok, report: reportFrom(outcome) };
  } finally {
    rmSync(brief, { force: true });
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

export function startJob(job: Job, options: JobOptions, finish: Finish): () => void {
  const stopped = new AbortController();
  const late = AbortSignal.timeout(options.timeoutMs);
  perform(job, options, AbortSignal.any([stopped.signal, late])).then(
    ({ ok, report }) => finish(ok && !late.aborted, late.aborted ? `It ran out of time.\n\n${report}` : report),
    (error: unknown) => finish(false, String(error)),
  );
  return () => stopped.abort();
}

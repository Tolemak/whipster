import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, type Dirent } from "node:fs";
import { lstat, opendir, readFile, readlink, rm, rmdir, stat, symlink, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { setTimeout as schedule } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import { amount, oneOf, STOP_REASONS, type Failure, type StopReason } from "../src/core/history.ts";
import { asArray, asObject, asString, isObject, type JsonObject } from "../src/core/json.ts";
import { endOf, parseCheckFailure, shorten } from "../src/core/ledger.ts";
import { changeText } from "../src/core/patch.ts";
import { canonical, isInside } from "../src/core/policy.ts";
import { redact } from "../src/core/redact.ts";
import {
  briefOf,
  COMMIT,
  defaultCommand,
  judgeBrief,
  modeOf,
  ownCommand,
  ownRunner,
  retryOf,
  StaleChange,
  type Job,
  type JobResult,
  type Runners,
} from "../src/core/runners.ts";
import { duration } from "../src/ui/duration.ts";
import { cannotRun, failureDetails, missingBash, OUTPUT_LIMIT, planCheck, withGitBash, withoutMarks, type Ended, type MissingBash, type Plan } from "./check.ts";
import { ONLY_FROM_PATH, programOf, shellOf, systemProgram } from "./lookup.ts";
import type { ProgramFile } from "./programs.ts";
import { hasError, statedReason, stderrReason } from "./stop-reason.ts";
import { isRunning } from "./windows.ts";

const PATCH_LIMIT = 60_000;
const TAIL = 3000;
const NOT_STARTED = { ok: false, code: null, signal: null, problem: "", stdout: "", stderr: "", errors: "", isLeft: false, isCut: false } as const;
const LISTED = 40;
const NAMED = 10;
const ROUNDS = 2;
const CHECKS_AT_ONCE = 2;
const FILES_AT_ONCE = 16;
const GIT_LIMIT_MS = 60_000;
const READ_FOR_MS = 5 * 60_000;
const KILL_GRACE_MS = 1000;
const EXIT_GRACE_MS = 3000;
const CLOSE_GRACE_MS = 2000;
const GONE_CHECK_MS = 20;
const TASKKILL_LIMIT_MS = 5000;
const PRIVATE = 0o700;
const REMOVAL = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const;
const checks = { running: 0, waiting: new Set<() => void>() };
const files = { running: 0, waiting: [] as (() => void)[] };
const leftBehind = new Map<ChildProcess, string>();
const stopping = new Map<ChildProcess, string>();
const applying = new Map<string, Promise<string>>();
const survived = new WeakSet<AbortSignal>();
const noHooks = { folder: "" };
const atWork: { programs?: ProgramFile } = {};
const reading: { last: LastRead | null } = { last: null };
const PLATFORM = process.platform;
const IS_WINDOWS = PLATFORM === "win32";
const TOKENS =/tokens used:?\s+(\d[\d\s.,]*)/giu;
const SHARED_FILE = "whipster-shared";
const REBUILT_FOLDER =
  /^(?:node_modules|vendor|\.?venv|dist|build|target|coverage|__pycache__|\.cache|\.(?:pytest|mypy|ruff)_cache|\.next|\.nuxt|\.output|\.svelte-kit|\.turbo|\.vite|\.gradle|\.tox|\.nox|\.npm|\.pnpm-store)$/u;
const INSTALLED_FOLDER = /^(?:node_modules|\.?venv|__pycache__|\.cache|\.(?:pytest|mypy|ruff)_cache|\.gradle|\.tox|\.nox|\.npm|\.pnpm-store)$/u;
const REBUILT_FILE = /^(?:.+\.(?:pyc|pyo|tsbuildinfo)|\.(?:es|style)lintcache|\.DS_Store|Thumbs\.db)$/u;
const COPY_MARK = /^(whipster-[0-9a-f]{8}(?:-commit)?)\.json$/u;
const OFFLINE = { GIT_NO_LAZY_FETCH: "1", GIT_LFS_SKIP_SMUDGE: "1" } as const;
const LFS_POINTER = "version https://git-lfs.github.com/spec/v1";
const LFS_POINTER_LIMIT = 1024;
const SUBMODULE = "160000 ";
const NO_REPOSITORY = /not a git repository \(or any/u;
const STAYS: Removal = { isGone: false, note: "" };
const UNVERIFIED = " Could not verify the files.";
const UNSEALED = "unknown";
const CHANGED =
  "the files changed after they were judged or after the check passed, or they or their base changed after they were read. Read the change again with read_change and use its new seal";
const LEFT =
  "Whipster could not stop everything it started: a program may still run and change the files. Do not rely on them before that program has ended.";
const DROPPED = /^(?:(?:CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID|CODEX_THREAD_ID)|WHIPSTER_(?:RUN_TOKEN|DELEGATE)$)/iu;

export interface JobOptions {
  readonly folder: string;
  readonly runners: Runners;
  /** The time for the agent, all its tries together. A command of the user's own also runs its check in it. */
  readonly timeoutMs: number;
  /** The time for each run of the check and for the prepare command, never more than `timeoutMs`. Waiting for a free place does not count. */
  readonly checkTimeoutMs?: number;
  readonly platform?: NodeJS.Platform;
}

interface Outcome extends Ended {
  readonly ok: boolean;
  readonly signal: string | null;
  readonly errors: string;
  /** Something still held its output after it was stopped, so a program may still run. */
  readonly isLeft: boolean;
  /** It was stopped before it ended by itself, so its exit code says nothing. */
  readonly isCut: boolean;
}

interface Listeners {
  readonly output?: (part: string) => void;
  readonly exit?: (code: number | null) => void;
  /** The folder whose files the program may change. It is remembered until the program ends, also across a restart. */
  readonly place?: string;
}

interface Content {
  readonly base: string;
  readonly repositories: readonly string[];
  readonly tree: string;
  /** Binds the files and their base: a change is accepted only while both are as they were checked, judged or read. */
  readonly seal: string;
}

interface LastRead {
  readonly place: string;
  readonly seal: string;
  readonly name: string;
  readonly text: string;
  readonly timer: NodeJS.Timeout;
}

interface Patch {
  readonly tree: string;
  readonly seal: string;
  /** The folders with a Git repository of their own, whose files are not in the patch. */
  readonly nested: readonly string[];
}

interface FiledResult extends JobResult {
  readonly file?: string;
}

interface Link {
  readonly path: string;
  readonly target: string;
  readonly type: "file" | "dir" | "junction";
}

interface Removal {
  readonly isGone: boolean;
  readonly note: string;
}


interface LastRead {
  readonly place: string;
  readonly seal: string;
  readonly name: string;
  readonly text: string;
  readonly timer: NodeJS.Timeout;
}

interface Ignored {
  readonly names: readonly string[];
  readonly count: number;
  /** The folders with a Git repository that has commits. */
  readonly repositories: readonly string[];
}

/** Hears where the worktree of a job is. While it `isPreparing`, no agent may start there and nobody may decide about it. */
type OnPlace = (place: string, isPreparing?: boolean) => void;

interface Run {
  readonly job: Job;
  readonly options: JobOptions;
  readonly name: string;
  readonly brief: string;
  readonly temp: string;
  readonly signal: AbortSignal;
  readonly clock: Clock;
  readonly onPlace: OnPlace;
}

interface Checked {
  readonly check: Outcome;
  readonly timedOut: boolean;
  readonly ms: number;
  /** The content at the moment the check ended with 0. */
  readonly seal: string;
}

interface Ran extends Checked {
  readonly plan: Plan;
  /** The step that was not started, because it needs a missing bash. */
  readonly reached: MissingBash | null;
}

/** The time limit of the agent. It stands still from the moment the agent ends until it starts again. */
class Clock {
  private readonly late = new AbortController();
  private timer: NodeJS.Timeout | undefined;
  private since = 0;
  private left: number;
  readonly signal = this.late.signal;

  constructor(ms: number) {
    this.left = ms;
    this.resume();
  }

  resume(): void {
    if (this.timer === undefined) {
      this.since = performance.now();
      this.timer = schedule(() => this.late.abort(), this.left);
    }
  }

  pause(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.left -= performance.now() - this.since;
    }
  }
}

function taskkill({ pid, exitCode }: ChildProcess): boolean {
  const args = ["/pid", String(pid), "/T", "/F"];
  return exitCode === null && spawnSync(systemProgram("taskkill", process.env), args, { windowsHide: true, timeout: TASKKILL_LIMIT_MS }).status === 0;
}

/**
 * Stops the programs a child started, as far as the system can still find them. Windows finds them only through a child that still runs,
 * and the id of one that ended may already belong to another program. False on Windows without a confirmation that all of them ended;
 * elsewhere the group shows it later.
 */
export function killTree(child: ChildProcess, platform = PLATFORM): boolean {
  if (child.pid === undefined) {
    return true;
  }
  if (platform === "win32") {
    return taskkill(child);
  }
  const group = -child.pid;
  try {
    process.kill(group, "SIGTERM");
  } catch {
    child.kill();
    return true;
  }
  schedule(() => {
    try {
      process.kill(group, "SIGKILL");
    } catch {
      return;
    }
  }, KILL_GRACE_MS).unref();
  return true;
}

function isAlive({ pid, exitCode, signalCode }: ChildProcess, platform: NodeJS.Platform): boolean {
  if (pid === undefined || platform === "win32") {
    return pid !== undefined && exitCode === null && signalCode === null;
  }
  try {
    return process.kill(-pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function makePrivate(folder: string, platform = process.platform): void {
  mkdirSync(folder, { recursive: true, mode: PRIVATE });
  if (platform !== "win32") {
    chmodSync(folder, PRIVATE);
  }
}

function isEmptyFolder(path: string): boolean {
  try {
    return readdirSync(path).length === 0;
  } catch {
    return false;
  }
}

function prepare(folder: string, platform = process.platform): void {
  makePrivate(folder, platform);
  const usual = join(dirname(folder), "no-hooks");
  if (dirname(noHooks.folder) === dirname(usual) && isEmptyFolder(noHooks.folder)) {
    return;
  }
  makePrivate(usual, platform);
  noHooks.folder = isEmptyFolder(usual) ? usual : mkdtempSync(`${usual}-`);
}

function environment(temp?: string): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => !DROPPED.test(name));
  const own = temp === undefined ? {} : { TEMP: temp, TMP: temp, TMPDIR: temp };
  return withGitBash({ ...Object.fromEntries(kept), ...own, WHIPSTER_RUN: "1" }, process.platform);
}

function agentEnvironment({ token }: Job): NodeJS.ProcessEnv {
  return { ...ONLY_FROM_PATH, ...(token === undefined ? {} : { WHIPSTER_RUN_TOKEN: token, WHIPSTER_DELEGATE: "1" }) };
}

function execute(
  command: string | readonly string[],
  cwd: string,
  input: string,
  signal: AbortSignal,
  temp?: string,
  extra: NodeJS.ProcessEnv = {},
  on: Listeners = {},
  platform = PLATFORM,
): Promise<Outcome> {
  if (signal.aborted) {
    return Promise.resolve(NOT_STARTED);
  }
  const env = { ...environment(temp), ...extra };
  const program = typeof command === "string" ? command : programOf(command[0] ?? "", env, process.platform);
  if (program === null) {
    const problem = `spawn ${command[0]} ENOENT`;
    return Promise.resolve({ ...NOT_STARTED, problem, stderr: problem });
  }
  return new Promise((resolve) => {
    const options = { cwd, env, windowsHide: true, detached: !IS_WINDOWS };
    const child =
      typeof command === "string"
        ? spawn(program, { ...options, shell: shellOf(env, process.platform) })
        : spawn(program, command.slice(1), options);
    keepProgram(child, on.place);
    let stdout = "";
    let stderr = "";
    let isCut = false;
    let leaving: NodeJS.Timeout | undefined;
    let closing: NodeJS.Timeout | undefined;
    let isOver = false;
    let isClosed = false;
    const stop = () => {
      clearTimeout(leaving);
      if (closing !== undefined) {
        return;
      }
      if (!killTree(child, platform)) {
        survived.add(signal);
      }
      closing = schedule(() => {
        if (isAlive(child, platform)) {
          survived.add(signal);
        }
        if (isClosed) {
          end(child.exitCode, child.signalCode);
          return;
        }
        leftBehind.set(child, cwd);
        child.once("close", () => leftBehind.delete(child));
        child.stdin.destroy();
        child.stdout.removeAllListeners("data").resume();
        child.stderr.removeAllListeners("data").resume();
        end(child.exitCode, child.signalCode, "", true);
      }, CLOSE_GRACE_MS);
    };
    const cut = () => {
      isCut = child.exitCode === null && child.signalCode === null;
      stop();
    };
    const end = (code: number | null, ending: string | null, problem = "", isLeft = false) => {
      isOver = true;
      clearTimeout(leaving);
      clearTimeout(closing);
      signal.removeEventListener("abort", cut);
      resolve({ ok: code === 0, code, signal: ending, problem, stdout, stderr: problem || stderr.slice(-TAIL), errors: stderr, isLeft, isCut });
    };
    const endWithGroup = (code: number | null, ending: string | null) => {
      if (isOver) {
        return;
      }
      if (signal.aborted && isAlive(child, platform)) {
        schedule(() => endWithGroup(code, ending), GONE_CHECK_MS);
      } else {
        end(code, ending);
      }
    };
    signal.addEventListener("abort", cut, { once: true });
    child.stdout.setEncoding("utf8").on("data", (part: string) => {
      on.output?.(part);
      stdout = (stdout + part).slice(-OUTPUT_LIMIT);
    });
    child.stderr.setEncoding("utf8").on("data", (part: string) => {
      stderr = (stderr + part).slice(-OUTPUT_LIMIT);
    });
    child.on("error", (error) => end(null, null, error.message));
    child.on("exit", (code) => {
      leaving = schedule(stop, EXIT_GRACE_MS);
      on.exit?.(code);
    });
    child.on("close", (code, ending) => {
      isClosed = true;
      if (on.place !== undefined) {
        stopGroup(child, on.place, closing !== undefined, platform);
      }
      endWithGroup(code, ending);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** Sets the file that keeps the programs at work and knows the ones that outlived the last run or left something running. */
export function keepPrograms(programs: ProgramFile): void {
  atWork.programs = programs;
}

function keepProgram(child: ChildProcess, place?: string): void {
  const { programs } = atWork;
  const { pid } = child;
  if (programs !== undefined && place !== undefined && pid !== undefined) {
    programs.add(pid, place);
    child.once("close", () => programs.end(pid));
  }
}

const hasGroup = ({ pid }: ChildProcess) => pid !== undefined && isRunning(-pid);

/**
 * Stops what a program that ended left in its group without holding the output. A group that was stopped before gets no second signal:
 * it has had its time, and its id may belong to another one when the output closes late. Windows has no groups.
 */
function stopGroup(child: ChildProcess, place: string, wasStopped: boolean, platform: NodeJS.Platform): void {
  if (platform === "win32" || !hasGroup(child)) {
    return;
  }
  if (!wasStopped) {
    killTree(child, platform);
  }
  stopping.set(child, place);
  schedule(() => stopping.delete(child), CLOSE_GRACE_MS).unref();
}

const isLeftIn = (place: string) =>
  Array.from(leftBehind.values()).some((cwd) => isInside(cwd, place)) || atWork.programs?.isLeftIn(place) === true;

/** Like `isLeftIn`, but first gives the groups that are being stopped there the time to end. */
async function staysIn(place: string): Promise<boolean> {
  if (Array.from(stopping).some(([child, cwd]) => isInside(cwd, place) && hasGroup(child))) {
    await delay(GONE_CHECK_MS);
    return staysIn(place);
  }
  return isLeftIn(place);
}

/** The warning for a report when a program may still change the files there, or nothing. */
export const leftNote = (place: string): string => (isLeftIn(place) ? LEFT : "");

const withLeft = (report: string, isLeft: boolean) => (isLeft && !report.includes(LEFT) ? `${LEFT}\n\n${report}`.trim() : report);

async function inTurn<T>(signal: AbortSignal, check: () => Promise<T>): Promise<T> {
  if (checks.running >= CHECKS_AT_ONCE && !signal.aborted) {
    await new Promise<void>((resolve) => {
      const wake = () => {
        checks.waiting.delete(wake);
        signal.removeEventListener("abort", wake);
        resolve();
      };
      checks.waiting.add(wake);
      signal.addEventListener("abort", wake, { once: true });
    });
    return inTurn(signal, check);
  }
  checks.running += 1;
  try {
    return await check();
  } finally {
    checks.running -= 1;
    checks.waiting.values().next().value?.();
  }
}

function runCheck({ options, signal, temp }: Run, command: string, cwd: string, sealNow: () => Promise<string>): Promise<Checked> {
  return inTurn(signal, async () => {
    const late = AbortSignal.timeout(Math.min(options.checkTimeoutMs ?? options.timeoutMs, options.timeoutMs));
    const since = performance.now();
    let sealing = Promise.resolve("");
    const exit = (code: number | null) => {
      sealing = code === 0 ? sealNow() : sealing;
    };
    const check = await execute(command, cwd, "", AbortSignal.any([signal, late]), temp, {}, { exit, place: cwd }, options.platform);
    const ms = performance.now() - since;
    const timedOut = check.isCut && late.aborted && !signal.aborted;
    return { check: { ...check, ok: check.ok && !timedOut }, timedOut, ms, seal: await sealing };
  });
}

async function runSteps(run: Run, line: string, cwd: string, sealNow: () => Promise<string>): Promise<Ran> {
  const plan = planCheck(line, `whipster-${randomBytes(8).toString("hex")}`);
  const missing = missingBash(plan, environment(run.temp), process.platform);
  const command = missing === null ? plan.command : missing.before;
  const done = command === "" ? { check: NOT_STARTED, timedOut: false, ms: 0, seal: "" } : await runCheck(run, command, cwd, sealNow);
  const reached = missing !== null && (command === "" || done.check.ok) ? missing : null;
  return { ...done, plan, check: reached === null ? done.check : NOT_STARTED, reached };
}

function endingOf({ check, timedOut, ms }: Ran): string {
  const stopped = check.isLeft ? `. ${LEFT}` : " and was stopped.";
  return timedOut ? `timed out after ${duration(ms)}${stopped}` : "failed.";
}

const failedStep = ({ plan, check, reached, timedOut }: Ran) =>
  reached === null ? failureDetails(plan, { ...check, stderr: check.errors, timedOut }, process.env) : notStarted(reached.step);

async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (files.running < FILES_AT_ONCE) {
    files.running += 1;
  } else {
    await new Promise<void>((resolve) => {
      files.waiting.push(resolve);
    });
  }
  try {
    return await work();
  } finally {
    const next = files.waiting.shift();
    if (next === undefined) {
      files.running -= 1;
    } else {
      next();
    }
  }
}

async function allOf<T>(work: readonly Promise<T>[]): Promise<readonly T[]> {
  await Promise.allSettled(work);
  return Promise.all(work);
}

function notStarted(step: string) {
  return { step: redact(step, process.env), code: null, signal: null, timedOut: false, output: "" };
}

function reportOf({ stdout, stderr }: Outcome): string {
  return stdout.trim() || stderr.trim();
}

function tokensOf({ stdout, stderr }: Outcome): number | null {
  const found = Array.from(`${stdout}\n${stderr}`.matchAll(TOKENS)).at(-1)?.[1]?.split(/[\r\n]/u)[0];
  return found === undefined ? null : Number(found.replace(/\D/gu, ""));
}

function failureOf(ok: boolean, reason: StopReason | null): Failure | null {
  if (reason === "limit" || reason === "timeout") {
    return reason;
  }
  return ok && reason === null ? null : "agent";
}

function sum(a: number | null, b: number | null): number | null {
  return b === null ? a : (a ?? 0) + b;
}

function usageOf(value: unknown): number | null {
  const usage = asObject(value);
  return [usage.input_tokens, usage.output_tokens, usage.cache_creation_input_tokens].map(amount).reduce(sum, null);
}

function summaryOf(stdout: string): JsonObject | null {
  try {
    const value: unknown = JSON.parse(stdout);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function claudeResult(parts: readonly string[]): JsonObject {
  for (const line of parts.join("").split("\n").reverse()) {
    const result = summaryOf(line);
    if (result !== null) {
      return result;
    }
  }
  return {};
}

class GrokStream {
  private pending = "";
  text = "";
  plain = "";
  problem = "";
  cause = "";
  failed = false;
  session = "";
  turns = false;
  tokens: number | null = null;

  push(part: string): void {
    const lines = (this.pending + part).split("\n");
    this.pending = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.replace(/\r$/u, "");
      if (line === "") {
        continue;
      }
      const event = summaryOf(line);
      if (event === null) {
        this.plain = `${this.plain}\n${line}`.slice(-OUTPUT_LIMIT);
        if (!this.failed && hasError(line)) {
          this.cause = "";
        }
        continue;
      }
      this.session = asString(event.sessionId) || this.session;
      switch (event.type) {
        case "usage":
          this.tokens = sum(this.tokens, usageOf(event.usage));
          break;
        case "text":
          this.text = (this.text + asString(event.data)).slice(-OUTPUT_LIMIT);
          break;
        case "max_turns_reached":
          this.turns = true;
          break;
        case "end":
          this.turns ||= event.stopReason === "max_turn_requests";
          this.tokens = usageOf(event.usage) ?? this.tokens;
          break;
        case "diagnostic":
        case "error":
          this.report(asString(event.message) || asString(event.data), event.type === "error");
          break;
      }
    }
  }

  private report(message: string, isError: boolean): void {
    this.problem = `${this.problem}\n${message}`.trim().slice(-TAIL);
    if (isError || !this.failed) {
      this.cause = message;
    }
    this.failed ||= isError;
  }
}

async function builtIn(run: Run, cwd: string, text: string, session = ""): Promise<JobResult> {
  const { job, brief, signal, temp, options, clock } = run;
  writeFileSync(brief, text, { mode: 0o600 });
  const stream = job.client === "grok" ? new GrokStream() : null;
  const parts: string[] = [];
  const output = (part: string) => {
    stream?.push(part);
    if (job.client === "claude") {
      parts.push(part);
    }
  };
  clock.resume();
  const on = { output, exit: () => clock.pause(), place: cwd };
  const outcome = await execute(defaultCommand(job, brief, session), cwd, text, signal, temp, agentEnvironment(job), on, options.platform);
  let { ok } = outcome;
  let report = reportOf(outcome);
  let answer = outcome.stdout.trim();
  let tokens: number | null;
  let id = "";
  let stopReason: StopReason | null = null;
  if (stream !== null) {
    stream.push("\n");
    ok &&= !stream.failed;
    id = stream.session;
    tokens = stream.tokens;
    answer = stream.text.trim();
    report = answer || stream.plain.trim() || stream.problem || outcome.stderr.trim();
    if (stream.turns) {
      stopReason = "max-turns";
    } else if (!ok || answer === "") {
      stopReason = stream.failed || !hasError(outcome.stderr) ? statedReason(stream.cause) : null;
    }
  } else if (job.client === "claude") {
    const result = claudeResult(parts);
    id = asString(result.session_id);
    tokens = usageOf(result.usage);
    answer = asString(result.result).trim();
    report = answer || outcome.stderr.trim() || (Object.keys(result).length === 0 ? outcome.stdout.trim() : "");
    ok &&= result.is_error !== true && typeof result.result === "string";
    if (result.subtype === "error_max_turns" || result.stop_reason === "max_turns") {
      stopReason = "max-turns";
    } else if (!ok && asArray(result.permission_denials).length > 0) {
      stopReason = "permission";
    } else if (!ok) {
      const messages = [result.subtype, result.stop_reason, result.error, result.message, ...asArray(result.errors)];
      if (result.is_error === true) {
        messages.push(result.result);
      }
      stopReason = statedReason(messages.map(asString).join("\n"));
    }
  } else {
    tokens = tokensOf(outcome);
  }
  if (!ok) {
    stopReason ??= stderrReason(outcome.stderr);
  }
  if (stopReason === "max-turns" && session === "" && /^[a-z0-9][a-z0-9_-]*$/iu.test(id) && !signal.aborted) {
    const prompt = "Turn limit reached. Finish only what is needed, then write the final report.";
    const resumed = await builtIn(run, cwd, prompt, id);
    return { ...resumed, report: withLeft(resumed.report, outcome.isLeft), tokens: sum(tokens, resumed.tokens) };
  }
  const failure = failureOf(ok && !signal.aborted, stopReason);
  const isSilent = failure === null && answer === "" && job.check !== "";
  return { failure, stopReason: isSilent ? "no-report" : stopReason, report: withLeft(report, outcome.isLeft), tokens, place: "" };
}

function textIn(path: string): string {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
}

function withFile(report: string, file: string): string {
  return file === "" || shorten(report) === report.trim() ? report : `${report}\n\nFull report: ${file}`;
}

function ownResult(outcome: Outcome, fields: readonly string[], check: string): FiledResult {
  const summary = summaryOf(outcome.stdout) ?? {};
  const path = fields.map((field) => asString(summary[field])).find((value) => value !== "") ?? "";
  let stopReason = oneOf(STOP_REASONS, summary.stopReason);
  if (!outcome.ok && stopReason === null) {
    const printed = summary.tests === "fail" ? null : stderrReason(outcome.stderr);
    stopReason = asString(summary.limit) === "" ? printed : "limit";
  }
  const place = summary.removed === true ? "" : asString(summary.worktree);
  const unverified = check !== "" && place !== "" && summary.tests !== "pass";
  const failedCheck = stopReason === null && (outcome.ok ? unverified : summary.tests === "fail");
  const written = textIn(path);
  const isSilent = failedCheck && summary.tests !== "fail" && written === "";
  const unchecked = summary.tests === "not run" ? "check-not-run" : "check";
  const failure = failedCheck ? unchecked : failureOf(outcome.ok, stopReason);
  const hide = (value: string) => redact(value, process.env);
  const byCommand = { step: "", code: outcome.code, signal: outcome.signal, timedOut: false, output: endOf(hide(outcome.errors)), byCommand: true };
  const isUnproven = failedCheck || (check !== "" && summary.tests === "fail");
  return {
    ...(isUnproven ? { checkFailure: parseCheckFailure(summary.failedCheck, hide) ?? byCommand } : {}),
    failure: isSilent ? "no-report" : failure,
    stopReason: isSilent ? "no-report" : stopReason,
    report: withLeft(written || reportOf(outcome), outcome.isLeft),
    file: written === "" ? "" : path,
    tokens: amount(summary.tokens) ?? tokensOf(outcome),
    place,
  };
}

async function git(
  cwd: string,
  args: readonly string[],
  extra: NodeJS.ProcessEnv = {},
  input = "",
  onOutput?: (part: string) => void,
): Promise<string> {
  const command = ["git", "-c", `core.hooksPath=${noHooks.folder}`, "-c", "core.fsmonitor=false", "-C", cwd, ...args];
  const limit = AbortSignal.timeout(GIT_LIMIT_MS);
  const parts: string[] = [];
  const output = onOutput ?? ((part: string) => void parts.push(part));
  const { ok, stderr } = await execute(command, cwd, input, limit, undefined, { ...ONLY_FROM_PATH, ...extra }, { output });
  if (!ok) {
    throw new Error(stderr.trim());
  }
  return parts.join("").trim();
}

const rootOf = (folder: string) => git(folder, ["rev-parse", "--show-toplevel"], { LC_ALL: "C" });
const headOf = (folder: string) => git(folder, ["rev-parse", "HEAD"]);

const sharedOf = async (folder: string) => canonical(await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));

const sharedList = async (copy: string) => join(await git(copy, ["rev-parse", "--path-format=absolute", "--git-dir"]), SHARED_FILE);

async function sharedIn(copy: string): Promise<readonly string[]> {
  try {
    return readFileSync(await sharedList(copy), "utf8").split("\n").filter((path) => path !== "");
  } catch {
    return [];
  }
}

async function requireObjects(folder: string, commit: string): Promise<void> {
  const objects = await git(folder, ["rev-list", "--objects", "--no-walk", "--missing=print", commit], OFFLINE);
  const missing = objects.split("\n").filter((line) => line.startsWith("?")).length;
  if (missing > 0) {
    throw new Error(`commit: ${missing} objects of commit ${commit} are missing in the repository of ${folder}, which looks like a partial clone. Whipster does not download them, fetch them first`);
  }
}

/** Looks only at object names, so a branch or tag that looks like a SHA is never taken for one. Never downloads objects. */
export async function findCommit(folder: string, commit: string): Promise<string> {
  const objects = COMMIT.test(commit) ? await git(folder, ["rev-parse", `--disambiguate=${commit.toLowerCase()}`], OFFLINE) : "";
  const kinds = objects === "" ? "" : await git(folder, ["cat-file", "--batch-check=%(objecttype) %(objectname)"], OFFLINE, `${objects}\n`);
  const [found, ...others] = kinds.split("\n").flatMap((line) => (line.startsWith("commit ") ? [line.trim().slice("commit ".length)] : []));
  if (found === undefined) {
    throw new Error(`commit: there is no commit ${commit} in the repository of ${folder}`);
  }
  if (others.length > 0) {
    throw new Error(`commit: ${commit} fits ${others.length + 1} commits in the repository of ${folder}, give more characters`);
  }
  await requireObjects(folder, found);
  const inside = await git(folder, ["rev-parse", "--show-prefix"]);
  const kind = await git(folder, ["cat-file", "-t", `${found}:${inside.replace(/\/$/u, "")}`], OFFLINE).catch(() => "");
  if (kind !== "tree") {
    throw new Error(`commit: the folder ${folder} does not exist in commit ${found}`);
  }
  return found;
}

const isShared = (shared: readonly string[], path: string) =>
  shared.some((item) => path === item || path.startsWith(`${item}/`));

const withoutShared = (shared: readonly string[], lines: string) =>
  lines
    .split("\n")
    .filter((line) => line !== "" && !isShared(shared, line.split("\t").at(-1) ?? ""))
    .join("\n");

const isIgnored = (cwd: string, path: string) =>
  git(cwd, ["check-ignore", "-q", "--", path]).then(
    () => true,
    () => false,
  );

async function checkShared(job: Job): Promise<void> {
  const share = job.share ?? [];
  const ignored = await Promise.all(share.map((path) => isIgnored(job.cwd, path)));
  const wrong = share.find((path, at) => ignored[at] !== true || statSync(join(job.cwd, path), { throwIfNoEntry: false })?.isDirectory() !== true);
  if (wrong !== undefined) {
    throw new Error(`share: ${wrong} must be a folder in ${job.cwd} that Git ignores`);
  }
}

async function linkShared(job: Job, copy: string, inside: string): Promise<void> {
  const share = (job.share ?? []).map((path) => path.replace(/[\\/]+$/u, ""));
  if (share.length === 0) {
    return;
  }
  const relative = share.map((path) => `${inside}${path.replaceAll("\\", "/")}`);
  writeFileSync(await sharedList(copy), `${Array.from(new Set([...(await sharedIn(copy)), ...relative])).join("\n")}\n`);
  for (const path of share) {
    const target = join(copy, inside, path);
    if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() !== true) {
      mkdirSync(dirname(target), { recursive: true });
      symlinkSync(join(job.cwd, path), target, IS_WINDOWS ? "junction" : "dir");
    }
  }
}

async function sharedLinks(copy: string): Promise<readonly string[]> {
  const paths = (await sharedIn(copy)).map((path) => join(copy, path));
  return paths.filter((path) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true);
}

async function baseOf(root: string, copy: string): Promise<string> {
  const first = (await git(copy, ["log", "--walk-reflogs", "--format=%H", "HEAD"]).catch(() => "")).split("\n").at(-1);
  return first || git(root, ["merge-base", await headOf(root), await headOf(copy)]);
}

async function repositoriesIn(place: string, inside: string): Promise<readonly string[]> {
  const others = await git(place, ["--literal-pathspecs", "ls-files", "--others", "--exclude-standard", "-z", "--", inside || "."]);
  return others.split("\0").filter((path) => path.endsWith("/")).map((path) => path.slice(0, -1));
}

async function changedGitlinks(place: string, base: string, tree: string): Promise<readonly string[]> {
  const fields = (await git(place, ["diff", "--raw", "-z", "--no-renames", "--ignore-submodules=none", base, tree])).split("\0");
  return fields.filter((_, at) => at % 2 === 1 && /^:\d+ 160000 /u.test(fields[at - 1] ?? ""));
}

async function snapshot(place: string, file: string, base?: string, inside = "", without: readonly string[] = []): Promise<string> {
  const index = await git(place, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  const draft = { GIT_INDEX_FILE: `${file}.index` };
  try {
    if (inside === "" && existsSync(index)) {
      const indexSecond = Number(statSync(index, { bigint: true }).mtimeNs / 1_000_000_000n);
      copyFileSync(index, draft.GIT_INDEX_FILE);
      utimesSync(draft.GIT_INDEX_FILE, indexSecond, indexSecond);
    } else if (inside !== "" && base !== undefined) {
      await git(place, ["read-tree", base], draft);
    }
    const excluded = without.map((path) => `:(exclude,literal)${path}`);
    await git(place, ["add", "--all", "--", `:(literal)${inside || "."}`, ...excluded], draft);
    const shared = await sharedIn(place);
    if (shared.length > 0) {
      await git(place, ["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--ignore-unmatch", "--", ...shared], draft);
    }
    return await git(place, ["write-tree"], draft);
  } finally {
    rmSync(draft.GIT_INDEX_FILE, { force: true });
  }
}

async function contentOf(root: string, cwd: string, place: string, file: string): Promise<Content> {
  const base = await baseOf(root, place);
  const inside = await git(cwd, ["rev-parse", "--show-prefix"]);
  const repositories = await repositoriesIn(place, inside);
  const tree = await snapshot(place, file, base, inside, repositories);
  return { base, repositories, tree, seal: `${base}..${tree}` };
}

async function checkWorktree(root: string, place: string): Promise<void> {
  if (canonical(await rootOf(place)) === canonical(root) || (await sharedOf(place)) !== (await sharedOf(root))) {
    throw new Error(`${place} is not a separate worktree of this project`);
  }
}

/** Only a patch with "--binary" can be applied. With "--full-index" Git names binary files without their content. */
async function diffInto(place: string, { base, tree }: Content, file: string, content: "--binary" | "--full-index"): Promise<void> {
  const plain = ["--no-color", "--no-textconv", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];
  await git(place, ["diff", content, ...plain, `--output=${file}`, base, tree]);
}

const nestedNote = (nested: readonly string[]) =>
  `Git keeps only a link to a folder with its own Git repository, not its files: ${firstOf(nested, NAMED).join(", ")}.`;

async function writePatch(root: string, cwd: string, place: string, file: string): Promise<Patch> {
  if (await staysIn(place)) {
    throw new Error("A program left behind by an agent or a check may still run and change the files. Decide again when it has ended.");
  }
  await checkWorktree(root, place);
  const content = await contentOf(root, cwd, place, file);
  const { base, repositories, tree, seal } = content;
  const nested = Array.from(new Set([...repositories, ...(await changedGitlinks(place, base, tree))]));
  await diffInto(place, content, file, "--binary");
  return { tree, seal, nested };
}

async function removeEmptyFolders(place: string, attempt = 0): Promise<boolean> {
  try {
    const entries = readdirSync(place, { recursive: true, withFileTypes: true });
    if (entries.some((entry) => !entry.isDirectory())) {
      return false;
    }
    let pending = Promise.resolve();
    for (const entry of entries.reverse()) {
      pending = pending.then(() => rmdir(join(entry.parentPath, entry.name)));
    }
    await pending;
    await rmdir(place);
    return true;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (attempt >= REMOVAL.maxRetries || (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY")) {
      return false;
    }
    await delay((attempt + 1) * REMOVAL.retryDelay);
    return removeEmptyFolders(place, attempt + 1);
  }
}

async function walk(folder: string, goesInto: (entry: Dirent, path: string) => boolean): Promise<void> {
  const deeper = await limited(async () => {
    const found: string[] = [];
    for await (const entry of await opendir(folder)) {
      const path = join(folder, entry.name);
      if (goesInto(entry, path)) {
        found.push(path);
      }
    }
    return found;
  });
  await allOf(deeper.map((path) => walk(path, goesInto)));
}

async function linksIn(folder: string): Promise<readonly string[]> {
  const links: string[] = [];
  await walk(folder, (entry, path) => {
    if (entry.isSymbolicLink()) {
      links.push(path);
    }
    return entry.isDirectory();
  });
  return links;
}

async function linkAt(path: string): Promise<Link> {
  const target = await readlink(path);
  const isFolder = await stat(path).then((found) => found.isDirectory(), () => false);
  const folderType = isAbsolute(target) ? "junction" : "dir";
  return { path, target, type: isFolder ? folderType : "file" };
}

const recordLinks = (paths: readonly string[]) => allOf(paths.map((path) => limited(() => linkAt(path))));

async function unlinkEvery(links: readonly Link[]): Promise<void> {
  let hasFailed = false;
  const remove = async ({ path }: Link) => {
    if (hasFailed) {
      return;
    }
    try {
      await unlink(path);
    } catch (error) {
      hasFailed = true;
      throw error;
    }
  };
  await allOf(links.map((link) => limited(() => remove(link))));
}

async function putBack(place: string, links: readonly Link[]): Promise<string> {
  const restore = async ({ path, target, type }: Link) => {
    await symlink(target, path, type).catch(() => {});
    const isBack = await lstat(path).then((found) => found.isSymbolicLink(), () => false);
    return isBack ? [] : [path.slice(place.length + 1).replaceAll("\\", "/")];
  };
  const lost = (await allOf(links.map((link) => limited(() => restore(link))))).flat();
  return lost.length === 0 ? "" : ` Links that could not be put back in the worktree: ${firstOf(lost, NAMED).join(", ")}.`;
}

async function deleteCopy(root: string, place: string, platform: NodeJS.Platform, ...flags: readonly string[]): Promise<Removal> {
  const record = await git(place, ["rev-parse", "--absolute-git-dir"]).catch(() => "");
  if (record === "") {
    return STAYS;
  }
  let links: readonly Link[] = [];
  let hidden = "";
  try {
    const shared = await sharedLinks(place);
    const others = platform === "win32" ? (await linksIn(place)).filter((path) => !shared.includes(path)) : [];
    links = await recordLinks([...shared, ...others]);
    await unlinkEvery(links.slice(0, shared.length));
    const mustBeClean = others.length > 0 && flags.length === 0;
    if (mustBeClean && (await git(place, ["status", "--porcelain", "--ignore-submodules=none"])) !== "") {
      throw new Error(`${place} has changes`);
    }
    await unlinkEvery(links.slice(shared.length));
    if (mustBeClean) {
      hidden = await git(place, ["ls-files", "--deleted", "-z"]);
      await git(place, ["update-index", "-z", "--skip-worktree", "--stdin"], {}, hidden);
    }
    await git(root, ["worktree", "remove", ...flags, place]);
    return { isGone: true, note: "" };
  } catch {
    if (!existsSync(record)) {
      return { isGone: await removeEmptyFolders(place), note: "" };
    }
    const note = await putBack(place, links);
    if (hidden !== "") {
      await git(place, ["update-index", "-z", "--no-skip-worktree", "--stdin"], {}, hidden).catch(() => "");
    }
    return { isGone: false, note };
  }
}

async function makeCopy(root: string, copy: string, platform = process.platform, commit = "HEAD", extra: NodeJS.ProcessEnv = {}): Promise<void> {
  if (existsSync(copy)) {
    throw new Error(`${copy} already exists`);
  }
  try {
    await git(root, ["worktree", "add", "--detach", copy, commit], extra);
  } catch (error) {
    const remove = () => git(root, ["worktree", "remove", "--force", copy]);
    let links: readonly Link[] = [];
    try {
      links = platform === "win32" && existsSync(copy) ? await recordLinks(await linksIn(copy)) : [];
      await unlinkEvery(links);
    } catch {
      throw new Error(`${error instanceof Error ? error.message : String(error)}${await putBack(copy, links)}${kept(copy)}`, { cause: error });
    }
    try {
      await remove();
    } catch {
      await rm(copy, REMOVAL).catch(() => {});
      await remove().catch(() => {});
    }
    throw error;
  }
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

const hasCommits = (place: string, path: string) =>
  git(place, ["--git-dir", join(place, path, ".git"), "rev-list", "--all", "-n", "1"]).then(
    (commit) => commit !== "",
    () => true,
  );

async function ignoredIn(place: string): Promise<Ignored> {
  const names: string[] = [];
  const folders: string[] = [];
  const nested: string[] = [];
  let count = 0;
  let pending = "";
  const add = (path: string) => {
    count += 1;
    names.push(path);
    names.sort();
    names.splice(NAMED);
  };
  const isRebuilt = (path: string) => dirname(path).split("/").some((parent) => REBUILT_FOLDER.test(parent));
  const addFile = (path: string) => {
    if (!isRebuilt(path) && !REBUILT_FILE.test(basename(path))) {
      add(path);
    }
  };
  const read = (part: string) => {
    const lines = (pending + part).split("\0");
    pending = lines.pop() ?? "";
    for (const line of lines.filter((text) => text.startsWith("!! "))) {
      const path = line.slice(3).replace(/\/$/u, "");
      if (isLink(join(place, path))) {
        continue;
      }
      if (!line.endsWith("/")) {
        addFile(path);
      } else if (!path.split("/").some((part) => INSTALLED_FOLDER.test(part))) {
        folders.push(join(place, path));
      }
    }
  };
  await git(place, ["status", "--porcelain", "-z", "--no-renames", "--ignored=matching", "--untracked-files=all"], {}, "", read);
  const goesInto = (entry: Dirent, path: string) => {
    const inside = path.slice(place.length + 1).replaceAll("\\", "/");
    if (entry.name === ".git") {
      nested.push(dirname(inside));
    }
    if (entry.isDirectory()) {
      return !INSTALLED_FOLDER.test(entry.name) && !(entry.name === ".git" && isRebuilt(inside));
    }
    if (!entry.isSymbolicLink()) {
      addFile(inside);
    }
    return false;
  };
  await allOf(folders.map((folder) => walk(folder, goesInto)));
  const own = await allOf(nested.map((path) => hasCommits(place, path)));
  return { names, count, repositories: nested.filter((_, at) => own[at]).sort() };
}

const kept = (path: string) => ` The worktree stays in ${path}`;

const ignoredNote = ({ names, count, repositories }: Ignored) =>
  [
    count === 0 ? "" : ` Files that Git ignores are only in the worktree: ${firstOf(names, NAMED, count).join(", ")}.`,
    repositories.length === 0 ? "" : ` Git repositories with commits in ignored folders are only in the worktree: ${firstOf(repositories, NAMED).join(", ")}.`,
  ].join("");

async function removeCopy(folder: string, root: string, place: string, platform = process.platform): Promise<Removal> {
  if (!isInside(place, folder)) {
    return STAYS;
  }
  if (await staysIn(place)) {
    return { isGone: false, note: kept(place) };
  }
  const ignored = await ignoredIn(place).catch(() => null);
  const warning = ignored === null ? UNVERIFIED : ignoredNote(ignored);
  const { isGone, note } = warning === "" ? await deleteCopy(root, place, platform) : { isGone: false, note: warning };
  return { isGone, note: note === "" ? "" : note + kept(place) };
}

async function discardCopy(root: string, copy: string, platform = process.platform): Promise<string> {
  const flags = ["--force", "--force"];
  const { isGone } = await deleteCopy(root, copy, platform, ...flags);
  if (!isGone) {
    await rm(copy, REMOVAL).catch(() => {});
    await git(root, ["worktree", "remove", ...flags, copy]).catch(() => "");
  }
  return existsSync(copy) ? kept(copy) : "";
}

const markOf = (copy: string) => `${copy}.json`;

/** Makes a worktree with a mark next to it. While the mark is there, the next start of Whipster may throw the worktree away. */
async function makeMarkedCopy(root: string, copy: string, platform = process.platform, commit?: string, extra?: NodeJS.ProcessEnv): Promise<void> {
  if (existsSync(copy)) {
    throw new Error(`${copy} already exists`);
  }
  const mark = { copy: basename(copy), repository: await sharedOf(root) };
  writeFileSync(markOf(copy), JSON.stringify(mark), { mode: 0o600, flag: "wx" });
  try {
    await makeCopy(root, copy, platform, commit, extra);
  } catch (error) {
    if (!existsSync(copy)) {
      rmSync(markOf(copy), { force: true });
    }
    throw error;
  }
}

async function discardMarkedCopy(root: string, copy: string, platform = process.platform): Promise<string> {
  if (await staysIn(copy)) {
    return kept(copy);
  }
  const left = await discardCopy(root, copy, platform);
  if (left === "") {
    rmSync(markOf(copy), { force: true });
  }
  return left;
}

function markedRepository(copy: string): string {
  if (lstatSync(markOf(copy), { throwIfNoEntry: false })?.isFile() !== true) {
    return "";
  }
  const mark = summaryOf(textIn(markOf(copy))) ?? {};
  return mark.copy === basename(copy) ? asString(mark.repository) : "";
}

function realPlace(path: string): string {
  try {
    return canonical(realpathSync.native(path));
  } catch {
    return canonical(path);
  }
}

async function isRegistered(repository: string, copy: string): Promise<boolean> {
  const list = await git(repository, ["worktree", "list", "--porcelain"]).catch(() => "");
  const places = list.split("\n").flatMap((line) => (line.startsWith("worktree ") ? [line.slice("worktree ".length)] : []));
  return places.some((place) => realPlace(place) === realPlace(copy));
}

/** Git registers a worktree before it writes files there and forgets it after they are gone, so a half-made copy is registered too. */
async function isOwnCopy(repository: string, copy: string): Promise<boolean> {
  const pointer = lstatSync(join(copy, ".git"), { throwIfNoEntry: false });
  if (pointer !== undefined && !pointer.isFile()) {
    return false;
  }
  if (pointer !== undefined && pointer.size > 0) {
    const shared = await sharedOf(copy).catch(() => "");
    if (shared === "" || realPlace(shared) !== realPlace(repository)) {
      return false;
    }
  }
  return isRegistered(repository, copy);
}

async function clearCommitCopy(copy: string): Promise<void> {
  const repository = markedRepository(copy);
  if (repository === "") {
    return;
  }
  const found = lstatSync(copy, { throwIfNoEntry: false });
  if (found !== undefined && !found.isDirectory()) {
    return;
  }
  if (found === undefined || (await isOwnCopy(repository, copy))) {
    await discardMarkedCopy(repository, copy);
  } else if (await removeEmptyFolders(copy)) {
    rmSync(markOf(copy), { force: true });
  }
}

/** Removes the worktrees of single commits and the half-prepared ones that a closed Whipster left behind, only those it marked itself. Call it before any job starts. */
export async function clearCommitCopies(folder: string): Promise<void> {
  const left = existsSync(folder) ? readdirSync(folder).flatMap((name) => COPY_MARK.exec(name)?.[1] ?? []) : [];
  if (left.length === 0) {
    return;
  }
  prepare(folder);
  await allOf(left.map((name) => clearCommitCopy(join(folder, name))));
}

async function retireCopy(folder: string, root: string, place: string, file: string, tree: string, platform = process.platform): Promise<string> {
  if (!isInside(place, folder)) {
    return kept(place);
  }
  const moved = `${file}.worktree`;
  try {
    await git(root, ["worktree", "move", place, moved]);
  } catch {
    return kept(place);
  }
  const current = await snapshot(moved, file).catch(() => null);
  const ignored = await ignoredIn(moved).catch(() => null);
  const changed = current === tree ? "" : " Files changed after the patch was taken or outside the task folder.";
  const warning = current === null || ignored === null ? UNVERIFIED : changed + ignoredNote(ignored);
  if (warning === "") {
    const { isGone, note } = await deleteCopy(root, moved, platform, "--force");
    return isGone ? "" : note + kept(moved);
  }
  const path = await git(root, ["worktree", "move", moved, place]).then(() => place, () => moved);
  return warning + kept(path);
}

async function applyPatch(root: string, file: string): Promise<void> {
  const key = canonical(root);
  const previous = applying.get(key) ?? Promise.resolve("");
  const next = previous.catch(() => "").then(() => git(root, ["apply", "--whitespace=nowarn", file]));
  applying.set(key, next);
  try {
    await next;
  } catch (error) {
    throw new Error(`The patch could not be applied to the current files. ${String(error)}`);
  } finally {
    if (applying.get(key) === next) {
      applying.delete(key);
    }
  }
}

export async function settleChange(
  folder: string,
  cwd: string,
  place: string,
  verdict: "accept" | "reject",
  seal?: string,
  platform?: NodeJS.Platform,
): Promise<string> {
  prepare(folder, platform);
  const root = await rootOf(cwd);
  const file = join(folder, `change-${randomBytes(4).toString("hex")}.patch`);
  const { tree, nested, ...found } = await writePatch(root, cwd, place, file);
  if (seal !== undefined && seal !== found.seal) {
    rmSync(file, { force: true });
    throw new StaleChange(CHANGED);
  }
  if (verdict === "accept") {
    await bringIn(root, file, nested);
    return `The change is now in ${root}, not committed.${await retireCopy(folder, root, place, file, tree, platform)}`;
  }
  const isEmpty = statSync(file).size === 0;
  if (isEmpty) {
    rmSync(file);
  }
  const left = nested.length === 0 ? await retireCopy(folder, root, place, file, tree, platform) : ` ${nestedNote(nested)}${kept(place)}`;
  return `The change was put aside.${isEmpty ? "" : ` You can bring it back with: git apply "${file}"`}${left}`;
}

async function bringIn(root: string, file: string, nested: readonly string[]): Promise<void> {
  try {
    if (nested.length > 0) {
      throw new Error(`${nestedNote(nested)} Nothing was applied. Send the change back, for example to take out the .git inside, or reject it.`);
    }
    if (statSync(file).size === 0) {
      throw new Error("There are no changes to apply.");
    }
    await applyPatch(root, file);
  } finally {
    rmSync(file, { force: true });
  }
}

function forgetRead(): void {
  clearTimeout(reading.last?.timer);
  reading.last = null;
}

function keepRead(read: Omit<LastRead, "timer">): void {
  forgetRead();
  reading.last = { ...read, timer: setTimeout(forgetRead, READ_FOR_MS).unref() };
}

/** Drops the text kept for the next pages of this change. */
export function forgetChange(place: string): void {
  if (reading.last?.place === place) {
    forgetRead();
  }
}

/** Reads a change without settling it. A null text means that the file is not part of the change. */
export async function readChange(folder: string, cwd: string, place: string, name: string): Promise<{ readonly seal: string; readonly text: string | null }> {
  prepare(folder);
  const root = await rootOf(cwd);
  const file = join(folder, `read-${randomBytes(4).toString("hex")}.patch`);
  await checkWorktree(root, place);
  const content = await contentOf(root, cwd, place, file);
  const { base, tree, seal } = content;
  const { last } = reading;
  if (last?.place === place && last.seal === seal && last.name === name) {
    last.timer.refresh();
    return { seal, text: last.text };
  }
  try {
    await diffInto(place, content, file, "--full-index");
    const names = await git(place, ["diff", "--name-status", "-z", base, tree]);
    const text = changeText(names, await readFile(file, "utf8"), name, process.env);
    if (text !== null) {
      keepRead({ place, seal, name, text });
    }
    return { seal, text };
  } finally {
    await rm(file, { force: true });
  }
}

function firstOf(all: readonly string[], limit: number, count = all.length): readonly string[] {
  return [...all.slice(0, limit), ...(count > limit ? [`and ${count - limit} more`] : [])];
}

function listed(lines: string): string {
  return firstOf(lines.split("\n").filter((line) => line !== ""), LISTED).join("\n");
}

const refused = ({ place }: Job, report: string): JobResult => ({ failure: "setup", stopReason: null, report, tokens: null, place });

async function canContinue(root: string, job: Job): Promise<boolean> {
  const inside = await git(job.cwd, ["rev-parse", "--show-prefix"]);
  try {
    const isTop = (await git(job.place, ["rev-parse", "--show-prefix"])) === "";
    if (!isTop || (await sharedOf(job.place)) !== (await sharedOf(root)) || !statSync(join(job.place, inside)).isDirectory()) {
      return false;
    }
    await git(job.place, ["status", "--porcelain", "--untracked-files=no"]);
    await baseOf(root, job.place);
    await linkShared(job, job.place, inside);
    return true;
  } catch {
    return false;
  }
}

async function changesIn(copy: string, base: string): Promise<{ readonly tracked: string; readonly added: string }> {
  const shared = await sharedIn(copy);
  const tracked = withoutShared(shared, await git(copy, ["diff", "--name-status", base]));
  const added = withoutShared(shared, await git(copy, ["ls-files", "--others", "--exclude-standard"]));
  return { tracked, added };
}

async function changedFiles(copy: string, base: string, staged = ""): Promise<string> {
  const { tracked, added } = await changesIn(copy, base);
  const lines = `${staged}\n${tracked}\n${added.replace(/^(?=.)/gmu, "A\t")}`.split("\n");
  return listed(Array.from(new Set(lines)).join("\n"));
}

/** Tells whether a link at this path would meet something that is already there, or a part of the path that is no plain folder. */
function isTaken(cwd: string, path: string): boolean {
  const parts = path.split(/[\\/]+/u);
  for (const at of parts.keys()) {
    const found = lstatSync(join(cwd, ...parts.slice(0, at + 1)), { throwIfNoEntry: false });
    if (found?.isDirectory() !== true) {
      return found !== undefined;
    }
  }
  return true;
}

/**
 * Runs the prepare command in a new worktree. Gives nothing when an agent may start there. Otherwise it says why not and removes the
 * worktree, because nobody has worked in it yet. A stopped command counts as failed, so the next run prepares a new worktree.
 * The shared folders are linked only later, so the command cannot change the real data through them.
 */
async function prepareCopy(copy: string, root: string, command: string, run: Run): Promise<Omit<JobResult, "place"> | null> {
  const { job, options, clock, onPlace } = run;
  onPlace(copy, true);
  clock.pause();
  const cwd = join(copy, await git(job.cwd, ["rev-parse", "--show-prefix"]));
  const ran = await runSteps(run, command, cwd, () => Promise.resolve(""));
  const isLeft = await staysIn(copy);
  const base = await baseOf(root, copy);
  const files = await changedFiles(copy, base, await git(copy, ["diff", "--cached", "--name-status", base]));
  const { ok } = ran.check;
  const taken = ok ? (job.share ?? []).filter((path) => isTaken(cwd, path)) : [];
  if (ok && !isLeft && files === "" && taken.length === 0) {
    rmSync(markOf(copy), { force: true });
    return null;
  }
  const failed = ran.reached === null ? endingOf(ran) : `could not run. ${ran.reached.reason}`;
  const left = isLeft ? kept(copy) : await discardMarkedCopy(root, copy, options.platform);
  const report = [
    `The worktree could not be prepared, so no agent was started. Prepare command "${redact(command, process.env)}": ${ok ? "ended without an error." : failed}${left}`,
    ...(files === "" ? [] : [`It changed files that Git does not ignore, and they would become part of the change. Use a command that leaves them alone, such as npm ci instead of npm install, or let Git ignore them:\n${files}`]),
    ...(taken.length === 0 ? [] : [`share: something is already at ${taken.join(", ")} in the worktree after this command, so the folder of the project cannot be linked there. Whipster replaces neither. Leave it out of share, or use a command that does not make it.`]),
  ].join("\n\n");
  return { failure: "setup", stopReason: null, tokens: null, report: withLeft(report, isLeft), checkFailure: ok ? undefined : failedStep(ran) };
}

/** Removes a new worktree after an error, unless it may hold work. */
async function undoCopy(root: string, copy: string, { folder, platform }: JobOptions): Promise<Removal> {
  if (existsSync(markOf(copy))) {
    const note = await discardMarkedCopy(root, copy, platform);
    return { isGone: note === "", note };
  }
  const isUntouched = await baseOf(root, copy).then(async (base) => base === (await headOf(copy)), () => false);
  return isUntouched ? removeCopy(folder, root, copy, platform) : STAYS;
}

/** The result of a job whose new worktree was not ready, with the earlier work when there is some. */
function besideEarlier(unprepared: Omit<JobResult, "place">, place: string): JobResult {
  const report = place === "" ? unprepared.report : `${unprepared.report}\n\nThe earlier work is untouched.${kept(place)}`;
  return { ...unprepared, report, place };
}

async function change(run: Run): Promise<JobResult> {
  const { job, options, name, onPlace } = run;
  const root = await rootOf(job.cwd);
  await checkShared(job);
  const isAgain = (job.notes !== "" || job.unfinished === true) && job.place !== "" && isInside(job.place, options.folder);
  if (isAgain && (await canContinue(root, job))) {
    onPlace(job.place);
    return changeIn(job.place, root, true, run);
  }
  const copy = join(options.folder, name);
  await (job.prepare === undefined ? makeCopy : makeMarkedCopy)(root, copy, options.platform);
  const earlier = () => (isAgain && existsSync(job.place) ? job.place : "");
  const startedAgain = () => (earlier() === "" ? "" : `\n\nThe work started again from the last commit.${kept(job.place)}`);
  try {
    const unprepared = job.prepare === undefined ? null : await prepareCopy(copy, root, job.prepare, run);
    if (unprepared !== null) {
      return besideEarlier(unprepared, earlier());
    }
    onPlace(copy);
    const result = await changeIn(copy, root, false, isAgain ? { ...run, job: { ...job, place: "" } } : run);
    if (result.place === "") {
      onPlace("");
    }
    return { ...result, report: result.report + startedAgain() };
  } catch (error) {
    const { isGone, note } = await undoCopy(root, copy, options);
    if (isGone) {
      onPlace(earlier());
    }
    const added = note + startedAgain();
    throw added === "" ? error : new Error(`${error instanceof Error ? error.message : String(error)}${added}`, { cause: error });
  }
}

async function changeIn(copy: string, root: string, isAgain: boolean, run: Run): Promise<JobResult> {
  const { job, options, name, signal } = run;
  const inside = await git(job.cwd, ["rev-parse", "--show-prefix"]);
  await linkShared(job, copy, inside);
  const base = await baseOf(root, copy);
  const cwd = join(copy, inside);
  let tokens: number | null = null;

  const changedNames = async () => {
    const { tracked, added } = await changesIn(copy, base);
    const paths = (line: string) => (line.includes("\t") ? line.split("\t").slice(1) : [line]);
    return `${tracked}\n${added}`.split("\n").flatMap(paths).filter((path) => path !== "");
  };

  const sealNow = () => contentOf(root, job.cwd, copy, join(options.folder, name)).then(({ seal }) => seal, () => UNSEALED);

  const verify = async () => {
    const ran = await runSteps(run, job.check, cwd, sealNow);
    const { plan, check, reached, timedOut } = ran;
    const tail = redact(withoutMarks(plan, `${check.stdout}\n${check.stderr}`), process.env).trim().slice(-TAIL) || "(no output)";
    const wasStopped = signal.aborted || timedOut;
    const found = check.ok || wasStopped ? null : (reached?.reason ?? cannotRun(plan, check, await changedNames(), process.platform));
    const reason = found === null ? null : redact(found, process.env);
    return { ran, tail, reason, wasStopped };
  };

  const attempt = async (round: number, text: string): Promise<Pick<JobResult, "failure" | "stopReason" | "report" | "checkFailure" | "seal">> => {
    const result = await builtIn(run, cwd, text);
    tokens = sum(tokens, result.tokens);
    if (result.failure !== null) {
      return result;
    }
    const { ran, tail, reason, wasStopped } = await verify();
    const { check, timedOut, seal } = ran;
    const isLeft = await staysIn(copy);
    const reportWith = (outcome: string) =>
      withLeft(`${result.report}\n\nCheck "${redact(job.check, process.env)}", attempt ${round}: ${outcome}`, isLeft);
    if (check.ok) {
      const passed = seal === UNSEALED ? `passed.${UNVERIFIED}` : "passed";
      return { failure: null, stopReason: null, report: reportWith(passed), seal };
    }
    if (reason === null && !wasStopped && !isLeft && round < ROUNDS) {
      return attempt(round + 1, retryOf(job, tail));
    }
    const failed = timedOut ? "check-timeout" : "check";
    const unchecked = reason === null ? failed : "check-not-run";
    const failure = result.stopReason === "no-report" ? "no-report" : unchecked;
    const problem = reason === null ? endingOf(ran) : `could not run. ${reason}`;
    return {
      failure,
      stopReason: failure === "no-report" ? failure : null,
      report: reportWith(problem),
      checkFailure: failedStep(ran),
    };
  };

  const { failure, stopReason, checkFailure, seal, ...attempted } = await attempt(1, briefOf(job, isAgain));
  const report = withLeft(attempted.report, await staysIn(copy));
  const head = await headOf(copy);
  const files = await changedFiles(copy, base);
  const ended = { failure, stopReason, checkFailure, tokens, ...(seal === undefined ? {} : { seal }) };
  if (head === base && files === "") {
    const { isGone, note } = isAgain && job.notes !== "" && failure !== null ? STAYS : await removeCopy(options.folder, root, copy, options.platform);
    return { ...ended, report: `${report}\n\nNo files were changed.${note}`, place: isGone ? "" : copy };
  }
  const commits = head === base ? [] : [`The agent committed its work in the worktree, up to ${head.slice(0, 12)}.`];
  return { ...ended, report: [report, "", ...commits, "Changed files:", files].join("\n"), place: copy };
}

async function judge(run: Run): Promise<JobResult> {
  const { job, options, name } = run;
  const file = join(options.folder, `${name}.patch`);
  try {
    const { seal, nested } = await writePatch(await rootOf(job.cwd), job.cwd, job.place, file);
    const patch = await readFile(file, "utf8");
    if (nested.length > 0) {
      return refused(job, `${nestedNote(nested)} The change was not judged, because it cannot be accepted like this.`);
    }
    if (job.seal !== undefined && job.seal !== seal) {
      return refused(job, `The change was not judged: ${CHANGED}.`);
    }
    if (patch.length > PATCH_LIMIT) {
      return refused(job, "The change is too long to be judged in one piece.");
    }
    return { ...(await read({ ...run, onPlace: () => {} }, judgeBrief(job, patch))), seal };
  } finally {
    rmSync(file, { force: true });
  }
}

async function read(run: Run, text: string): Promise<FiledResult> {
  const { job, options, name, brief, signal, clock } = run;
  const own = ownRunner(options.runners, job);
  if (own !== undefined) {
    writeFileSync(brief, text, { mode: 0o600 });
    const exit = () => clock.pause();
    const on = { exit, place: job.judges || job.place === "" ? job.cwd : job.place };
    const outcome = await execute(ownCommand(own, job, brief, name), job.cwd, "", signal, undefined, agentEnvironment(job), on, options.platform);
    const result = ownResult(outcome, own.report, job.check);
    const isCutOff = result.failure === null && (job.check === "" || result.place === "");
    return signal.aborted ? { ...result, failure: isCutOff ? "agent" : result.failure, report: `${result.report}\n\nThe stopped run was called ${name}.` } : result;
  }
  return builtIn(run, job.cwd, text);
}

function filesIn(folder: string): string {
  const all = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return listed(all.map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1).replaceAll("\\", "/")).join("\n"));
}

const compareTrees = (place: string, from: string, to: string): Promise<string | null> =>
  from === to ? Promise.resolve("") : git(place, ["diff", "--name-only", from, to]).catch(() => null);

async function thrownAway(copy: string, before: string | null, file: string): Promise<string> {
  const after = await snapshot(copy, file).catch(() => null);
  const changed = before === null || after === null ? null : await compareTrees(copy, before, after);
  const ignored = await ignoredIn(copy).catch(() => null);
  if (changed === null || ignored === null) {
    return "\n\nCould not check whether the agent changed files in the worktree. If it did, they were thrown away.";
  }
  const names = [listed(changed), ...firstOf(ignored.names, NAMED, ignored.count)].filter((line) => line !== "");
  return names.length === 0 ? "" : `\n\nThe agent changed files in the worktree, although the task only reads. The changes were thrown away:\n${names.join("\n")}`;
}

const shownPaths = (paths: readonly string[]) =>
  firstOf(paths.map((path) => (/\p{Cc}/u.test(path) ? JSON.stringify(path) : path)), LISTED).join(", ");

async function submodulesIn(root: string, commit: string): Promise<string> {
  const entries = (await git(root, ["ls-tree", "-r", "-z", "--full-tree", commit], OFFLINE)).split("\0");
  const paths = entries.filter((entry) => entry.startsWith(SUBMODULE)).map((entry) => entry.slice(entry.indexOf("\t") + 1));
  return paths.length === 0 ? "" : ` Submodules are not present in the worktree, so their files cannot be read there: ${shownPaths(paths)}.`;
}

function isPointer(path: string): boolean {
  return statSync(path).size < LFS_POINTER_LIMIT && readFileSync(path, "utf8").startsWith(LFS_POINTER);
}

async function pointersIn(copy: string): Promise<string> {
  const search = ["grep", "-l", "-z", "-a", "-F", "--no-color", "--no-recurse-submodules", "-e", LFS_POINTER];
  try {
    const found = await git(copy, search, OFFLINE).catch((error: unknown) => {
      if (error instanceof Error && error.message === "") {
        return "";
      }
      throw error;
    });
    const paths = found.split("\0").filter((path) => path !== "" && isPointer(join(copy, path)));
    return paths.length === 0 ? "" : ` Git LFS files are only pointers in the worktree, so their content cannot be read there: ${shownPaths(paths)}.`;
  } catch {
    return " Could not check whether Git LFS files in the worktree are only pointers.";
  }
}

async function readCommit(run: Run, wanted: string): Promise<FiledResult> {
  const { job, options, name, onPlace } = run;
  const commit = await findCommit(job.cwd, wanted);
  const root = await rootOf(job.cwd);
  const inside = await git(job.cwd, ["rev-parse", "--show-prefix"]);
  const copy = join(options.folder, `${name}-commit`);
  const file = join(options.folder, name);
  const submodules = await submodulesIn(root, commit);
  await makeMarkedCopy(root, copy, options.platform, commit, OFFLINE);
  onPlace(copy);
  const commitGaps = submodules + (await pointersIn(copy));
  const before = await snapshot(copy, file).catch(() => null);
  const there: Job = { ...job, cwd: join(copy, inside), commit, commitGaps };
  const result = await read({ ...run, job: there }, briefOf(there)).catch(
    (error: unknown): FiledResult => ({ failure: "setup", stopReason: null, report: String(error), tokens: null, place: "" }),
  );
  const changes = await thrownAway(copy, before, file);
  const left = await discardMarkedCopy(root, copy, options.platform);
  return { ...result, report: `This task read commit ${commit}.${commitGaps}${left}\n\n${result.report}${changes}`, place: "" };
}

async function runHere(run: Run): Promise<FiledResult> {
  const { job } = run;
  const output = join(job.cwd, job.output ?? "");
  let isUnknown = false;
  const root = await rootOf(job.cwd).catch((error: unknown) => {
    isUnknown = !NO_REPOSITORY.test(String(error));
    return "";
  });
  const isGit = root !== "";
  if (isGit && !(await isIgnored(job.cwd, `${(job.output ?? "").replace(/[\\/]+$/u, "")}/`))) {
    throw new Error(`output: ${job.output} must be a folder that Git ignores, so results never mix with the project's files`);
  }
  mkdirSync(output, { recursive: true });
  const state = (tag: string) => (isGit ? snapshot(root, join(run.options.folder, `${run.name}-${tag}`)).catch(() => null) : Promise.resolve(isUnknown ? null : ""));
  const before = await state("before");
  const result = await read(run, briefOf({ ...job, output }));
  const after = await state("after");
  const changed = before === null || after === null ? null : await compareTrees(root, before, after);
  const files = filesIn(output);
  return {
    ...result,
    report: [
      result.report,
      "",
      `Results are in ${output}:`,
      files || "(no files)",
      ...(changed === null ? ["", "Could not compare the project files before and after the run, so changes in them are not listed."] : []),
      ...(changed === null || changed === "" ? [] : ["", "Project files changed while it ran, by this agent or someone else:", listed(changed)]),
    ].join("\n"),
  };
}

async function perform(run: Run): Promise<FiledResult> {
  const { job, options, brief, temp } = run;
  prepare(options.folder, options.platform);
  makePrivate(temp, options.platform);
  try {
    if (job.judges) {
      return await judge(run);
    }
    if (await staysIn(modeOf(job) === "run" ? job.cwd : job.place)) {
      return refused(job, `${LEFT}\n\nThe agent was not started again.`);
    }
    if (modeOf(job) === "run") {
      return await runHere(run);
    }
    if (modeOf(job) === "read" && job.commit !== undefined) {
      return await readCommit(run, job.commit);
    }
    const isOwn = options.runners[job.client] !== undefined;
    if (isOwn && ((job.share ?? []).length > 0 || job.prepare !== undefined)) {
      throw new Error(`${job.prepare === undefined ? "share" : "prepare"}: ${job.client} has its own command in the config file, which makes the worktree itself, so Whipster cannot link folders into it or prepare it`);
    }
    return job.check !== "" && !isOwn ? await change(run) : await read(run, briefOf(job, false, isOwn));
  } finally {
    rmSync(brief, { force: true });
    await rm(temp, REMOVAL).catch(() => {});
  }
}

export function startJob(
  job: Job,
  options: JobOptions,
  finish: (result: JobResult) => void,
  onPlace: OnPlace = () => {},
): () => void {
  const stopped = new AbortController();
  const clock = new Clock(options.timeoutMs);
  const late = clock.signal;
  const name = `whipster-${randomBytes(4).toString("hex")}`;
  let place = job.place;
  const run: Run = {
    job,
    options,
    name,
    brief: join(options.folder, `${name}.md`),
    temp: join(options.folder, `${name}-temp`),
    signal: AbortSignal.any([stopped.signal, late]),
    clock,
    onPlace: (next, isPreparing = false) => {
      place = isPreparing ? place : next;
      onPlace(next, isPreparing);
    },
  };
  const complete = ({ file = "", ...result }: FiledResult) => {
    clock.pause();
    const shown = redact(result.report, process.env);
    const text = late.aborted ? `It ran out of time.\n\n${shown}` : shown;
    const full = job.judges ? text : withFile(text, file);
    const hide = (value: string) => (job.token === undefined ? value : value.replaceAll(job.token, "***"));
    const report = hide(full);
    const failed = result.checkFailure;
    const safe = { ...result, report, ...(survived.has(run.signal) ? { isAlive: true } : {}), ...(failed === undefined ? {} : { checkFailure: { ...failed, step: hide(failed.step), output: hide(failed.output) } }) };
    finish(late.aborted ? { ...safe, failure: "timeout", stopReason: "timeout" } : safe);
  };
  perform(run).then(
    complete,
    (error: unknown) => complete({ failure: "setup", stopReason: null, report: String(error), tokens: null, place }),
  );
  return () => stopped.abort();
}

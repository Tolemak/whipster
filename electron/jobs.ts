import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, type Dirent } from "node:fs";
import { lstat, opendir, readlink, rm, rmdir, stat, symlink, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { setTimeout as schedule } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import { amount, oneOf, STOP_REASONS, type Failure, type StopReason } from "../src/core/history.ts";
import { asArray, asObject, asString, isObject, type JsonObject } from "../src/core/json.ts";
import { endOf, parseCheckFailure, shorten } from "../src/core/ledger.ts";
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
  type Job,
  type JobResult,
  type Runners,
} from "../src/core/runners.ts";
import { cannotRun, failureDetails, missingBash, OUTPUT_LIMIT, planCheck, withGitBash, withoutMarks, type Ended } from "./check.ts";
import { ONLY_FROM_PATH, programOf, shellOf, systemProgram } from "./lookup.ts";

const PATCH_LIMIT = 60_000;
const TAIL = 3000;
const NOT_STARTED = { ok: false, code: null, signal: null, problem: "", stdout: "", stderr: "", errors: "" } as const;
const LISTED = 40;
const NAMED = 10;
const ROUNDS = 2;
const CHECKS_AT_ONCE = 2;
const FILES_AT_ONCE = 16;
const GIT_LIMIT_MS = 60_000;
const KILL_GRACE_MS = 1000;
const CLOSE_GRACE_MS = 2000;
const TASKKILL_LIMIT_MS = 5000;
const PRIVATE = 0o700;
const REMOVAL = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const;
const checks = { running: 0, waiting: new Set<() => void>() };
const files = { running: 0, waiting: [] as (() => void)[] };
const applying = new Map<string, Promise<string>>();
const noHooks = { folder: "" };
const IS_WINDOWS = process.platform === "win32";
const LIMIT_WORDS = /rate[ _-]?limit|usage limit|hit your limit|quota exceeded|too many requests/iu;
const TOKENS = /tokens used:?\s+(\d[\d\s.,]*)/giu;
const SHARED_FILE = "whipster-shared";
const REBUILT_FOLDER =
  /^(?:node_modules|vendor|\.?venv|dist|build|target|coverage|__pycache__|\.cache|\.(?:pytest|mypy|ruff)_cache|\.next|\.nuxt|\.output|\.svelte-kit|\.turbo|\.vite|\.gradle|\.tox|\.nox|\.npm|\.pnpm-store)$/u;
const REBUILT_FILE = /^(?:.+\.(?:pyc|pyo|tsbuildinfo)|\.(?:es|style)lintcache|\.DS_Store|Thumbs\.db)$/u;
const COMMIT_MARK = /^(whipster-[0-9a-f]{8}-commit)\.json$/u;
const OFFLINE = { GIT_NO_LAZY_FETCH: "1", GIT_LFS_SKIP_SMUDGE: "1" } as const;
const LFS_POINTER = "version https://git-lfs.github.com/spec/v1";
const LFS_POINTER_LIMIT = 1024;
const SUBMODULE = "160000 ";
const NO_REPOSITORY = /not a git repository \(or any/u;
const STAYS: Removal = { isGone: false, note: "" };
const UNVERIFIED = " Could not verify the files.";
const DROPPED = /^(?:(?:CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID|CODEX_THREAD_ID)|WHIPSTER_(?:RUN_TOKEN|DELEGATE)$)/iu;

export interface JobOptions {
  readonly folder: string;
  readonly runners: Runners;
  readonly timeoutMs: number;
  readonly platform?: NodeJS.Platform;
}

interface Outcome extends Ended {
  readonly ok: boolean;
  readonly signal: string | null;
  readonly errors: string;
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

interface Ignored {
  readonly names: readonly string[];
  readonly count: number;
}

interface Run {
  readonly job: Job;
  readonly options: JobOptions;
  readonly name: string;
  readonly brief: string;
  readonly temp: string;
  readonly signal: AbortSignal;
  readonly onPlace: (place: string) => void;
}

export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || (IS_WINDOWS && child.exitCode !== null)) {
    return;
  }
  if (IS_WINDOWS) {
    spawnSync(systemProgram("taskkill", process.env), ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: TASKKILL_LIMIT_MS });
    return;
  }
  const group = -child.pid;
  try {
    process.kill(group, "SIGTERM");
  } catch {
    child.kill();
    return;
  }
  schedule(() => {
    try {
      process.kill(group, "SIGKILL");
    } catch {
      return;
    }
  }, KILL_GRACE_MS).unref();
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
  onOutput?: (part: string) => void,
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
    let stdout = "";
    let stderr = "";
    let closing: NodeJS.Timeout | undefined;
    const stop = () => {
      killTree(child);
      closing = schedule(() => {
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
        end(child.exitCode, child.signalCode);
      }, CLOSE_GRACE_MS);
    };
    const end = (code: number | null, ending: string | null, problem = "") => {
      clearTimeout(closing);
      signal.removeEventListener("abort", stop);
      resolve({ ok: code === 0, code, signal: ending, problem, stdout, stderr: problem || stderr.slice(-TAIL), errors: stderr });
    };
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8").on("data", (part: string) => {
      onOutput?.(part);
      stdout = (stdout + part).slice(-OUTPUT_LIMIT);
    });
    child.stderr.setEncoding("utf8").on("data", (part: string) => {
      stderr = (stderr + part).slice(-OUTPUT_LIMIT);
    });
    child.on("error", (error) => end(null, null, error.message));
    child.on("close", (code, ending) => end(code, ending));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

async function inTurn(signal: AbortSignal, check: () => Promise<Outcome>): Promise<Outcome> {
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

function diagnostic(text: string): StopReason | null {
  return /permission required/iu.test(text) ? "permission" : LIMIT_WORDS.test(text) ? "limit" : null;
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
          this.failed ||= event.type === "error";
          this.problem = [this.problem, asString(event.message) || asString(event.data)].join("\n").trim().slice(-TAIL);
          break;
      }
    }
  }
}

async function builtIn(run: Run, cwd: string, text: string, session = ""): Promise<JobResult> {
  const { job, brief, signal, temp } = run;
  writeFileSync(brief, text, { mode: 0o600 });
  const stream = job.client === "grok" ? new GrokStream() : null;
  const parts: string[] = [];
  const outcome = await execute(defaultCommand(job, brief, session), cwd, text, signal, temp, agentEnvironment(job), (part) => {
    stream?.push(part);
    if (job.client === "claude") {
      parts.push(part);
    }
  });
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
      stopReason = diagnostic(`${stream.problem}\n${outcome.stderr}`);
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
      stopReason = diagnostic(messages.map(asString).join("\n"));
    }
  } else {
    tokens = tokensOf(outcome);
  }
  if (!ok) {
    stopReason ??= diagnostic(outcome.stderr);
  }
  if (stopReason === "max-turns" && session === "" && /^[a-z0-9][a-z0-9_-]*$/iu.test(id) && !signal.aborted) {
    const prompt = "Turn limit reached. Finish only what is needed, then write the final report.";
    const resumed = await builtIn(run, cwd, prompt, id);
    return { ...resumed, tokens: sum(tokens, resumed.tokens) };
  }
  const failure = failureOf(ok && !signal.aborted, stopReason);
  const isSilent = failure === null && answer === "" && job.check !== "";
  return { failure, stopReason: isSilent ? "no-report" : stopReason, report, tokens, place: "" };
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
    stopReason = asString(summary.limit) !== "" ? "limit" : diagnostic(outcome.stderr);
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
    report: written || reportOf(outcome),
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
  const output: string[] = [];
  const { ok, stderr } = await execute(command, cwd, input, limit, undefined, { ...ONLY_FROM_PATH, ...extra }, onOutput ?? ((part) => output.push(part)));
  if (!ok) {
    throw new Error(stderr.trim());
  }
  return output.join("").trim();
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

async function snapshot(place: string, file: string, base?: string, inside = ""): Promise<string> {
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
    await git(place, ["--literal-pathspecs", "add", "--all", "--", inside || "."], draft);
    const shared = await sharedIn(place);
    if (shared.length > 0) {
      await git(place, ["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--ignore-unmatch", "--", ...shared], draft);
    }
    return await git(place, ["write-tree"], draft);
  } finally {
    rmSync(draft.GIT_INDEX_FILE, { force: true });
  }
}

async function writePatch(root: string, cwd: string, place: string, file: string): Promise<string> {
  if (canonical(await rootOf(place)) === canonical(root) || (await sharedOf(place)) !== (await sharedOf(root))) {
    throw new Error(`${place} is not a separate worktree of this project`);
  }
  const base = await baseOf(root, place);
  const inside = await git(cwd, ["rev-parse", "--show-prefix"]);
  const tree = await snapshot(place, file, base, inside);
  const plain = ["--no-color", "--no-textconv", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];
  await git(place, ["diff", "--binary", ...plain, `--output=${file}`, base, tree]);
  return tree;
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

async function ignoredIn(place: string): Promise<Ignored> {
  const names: string[] = [];
  const folders: string[] = [];
  let count = 0;
  let pending = "";
  const add = (path: string) => {
    count += 1;
    names.push(path);
    names.sort();
    names.splice(NAMED);
  };
  const read = (part: string) => {
    const lines = (pending + part).split("\0");
    pending = lines.pop() ?? "";
    for (const line of lines.filter((text) => text.startsWith("!! "))) {
      const path = line.slice(3);
      const parents = path.split("/");
      const name = parents.pop() ?? "";
      if (parents.some((parent) => REBUILT_FOLDER.test(parent)) || REBUILT_FILE.test(name)) {
        continue;
      }
      if (name === "") {
        folders.push(join(place, path));
      } else if (!isLink(join(place, path))) {
        add(path);
      }
    }
  };
  await git(place, ["status", "--porcelain", "-z", "--no-renames", "--ignored=matching", "--untracked-files=all"], {}, "", read);
  const goesInto = (entry: Dirent, path: string) => {
    if (entry.isDirectory()) {
      return !REBUILT_FOLDER.test(entry.name);
    }
    if (!entry.isSymbolicLink() && !REBUILT_FILE.test(entry.name)) {
      add(path.slice(place.length + 1).replaceAll("\\", "/"));
    }
    return false;
  };
  await allOf(folders.map((folder) => walk(folder, goesInto)));
  return { names, count };
}

const kept = (path: string) => ` The worktree stays in ${path}`;

const ignoredNote = ({ names, count }: Ignored) =>
  count === 0 ? "" : ` Files that Git ignores are only in the worktree: ${firstOf(names, NAMED, count).join(", ")}.`;

async function removeCopy(folder: string, root: string, place: string, platform = process.platform): Promise<Removal> {
  if (!isInside(place, folder)) {
    return STAYS;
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

async function makeCommitCopy(root: string, copy: string, commit: string, platform = process.platform): Promise<void> {
  if (existsSync(copy)) {
    throw new Error(`${copy} already exists`);
  }
  const mark = { copy: basename(copy), repository: await sharedOf(root) };
  writeFileSync(markOf(copy), JSON.stringify(mark), { mode: 0o600, flag: "wx" });
  try {
    await makeCopy(root, copy, platform, commit, OFFLINE);
  } catch (error) {
    if (!existsSync(copy)) {
      rmSync(markOf(copy), { force: true });
    }
    throw error;
  }
}

async function discardCommitCopy(root: string, copy: string, platform = process.platform): Promise<string> {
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
    await discardCommitCopy(repository, copy);
  } else if (await removeEmptyFolders(copy)) {
    rmSync(markOf(copy), { force: true });
  }
}

/** Removes the worktrees of single commits that a closed Whipster left behind, only those it marked itself. Call it before any job starts. */
export async function clearCommitCopies(folder: string): Promise<void> {
  const left = existsSync(folder) ? readdirSync(folder).flatMap((name) => COMMIT_MARK.exec(name)?.[1] ?? []) : [];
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
  const found = await writePatch(root, cwd, place, file);
  if (seal !== undefined && seal !== found) {
    rmSync(file, { force: true });
    throw new Error("the files changed after they were judged");
  }
  if (verdict === "accept") {
    try {
      if (statSync(file).size === 0) {
        throw new Error("There are no changes to apply.");
      }
      await applyPatch(root, file);
    } finally {
      rmSync(file, { force: true });
    }
  }
  const left = await retireCopy(folder, root, place, file, found, platform);
  return verdict === "accept"
    ? `The change is now in ${root}, not committed.${left}`
    : `The change was put aside. You can bring it back with: git apply "${file}"${left}`;
}

function firstOf(all: readonly string[], limit: number, count = all.length): readonly string[] {
  return [...all.slice(0, limit), ...(count > limit ? [`and ${count - limit} more`] : [])];
}

function listed(lines: string): string {
  return firstOf(lines.split("\n").filter((line) => line !== ""), LISTED).join("\n");
}

async function change(run: Run): Promise<JobResult> {
  const { job, options, name, onPlace } = run;
  const root = await rootOf(job.cwd);
  await checkShared(job);
  if (job.notes !== "" && job.place !== "" && isInside(job.place, options.folder)) {
    onPlace(job.place);
    return changeIn(job.place, root, true, run);
  }
  const copy = join(options.folder, name);
  await makeCopy(root, copy, options.platform);
  onPlace(copy);
  try {
    return await changeIn(copy, root, false, run);
  } catch (error) {
    const isUntouched = await baseOf(root, copy).then(async (base) => base === (await headOf(copy)), () => false);
    const { isGone, note } = isUntouched ? await removeCopy(options.folder, root, copy, options.platform) : STAYS;
    if (isGone) {
      onPlace("");
    }
    throw note === "" ? error : new Error(`${error instanceof Error ? error.message : String(error)}${note}`, { cause: error });
  }
}

async function changeIn(copy: string, root: string, isAgain: boolean, run: Run): Promise<JobResult> {
  const { job, options, temp, signal } = run;
  const inside = await git(job.cwd, ["rev-parse", "--show-prefix"]);
  await linkShared(job, copy, inside);
  const base = await baseOf(root, copy);
  const cwd = join(copy, inside);
  let tokens: number | null = null;

  const changes = async () => {
    const shared = await sharedIn(copy);
    const tracked = withoutShared(shared, await git(copy, ["diff", "--name-status", base]));
    const added = withoutShared(shared, await git(copy, ["ls-files", "--others", "--exclude-standard"]));
    return { tracked, added };
  };
  const changedNames = async () => {
    const { tracked, added } = await changes();
    const paths = (line: string) => (line.includes("\t") ? line.split("\t").slice(1) : [line]);
    return `${tracked}\n${added}`.split("\n").flatMap(paths).filter((path) => path !== "");
  };

  const attempt = async (round: number, text: string): Promise<Pick<JobResult, "failure" | "stopReason" | "report" | "checkFailure">> => {
    const result = await builtIn(run, cwd, text);
    tokens = sum(tokens, result.tokens);
    if (result.failure !== null) {
      return result;
    }
    const plan = planCheck(job.check, `whipster-${randomBytes(8).toString("hex")}`);
    const missing = missingBash(plan, environment(temp), process.platform);
    const command = missing === null ? plan.command : missing.before;
    const done = command === "" ? NOT_STARTED : await inTurn(signal, () => execute(command, cwd, "", signal, temp));
    const reached = missing !== null && (command === "" || done.ok) ? missing : null;
    const check = reached === null ? done : NOT_STARTED;
    const tail = redact(withoutMarks(plan, `${check.stdout}\n${check.stderr}`), process.env).trim().slice(-TAIL) || "(no output)";
    const found = check.ok || signal.aborted ? null : (reached?.reason ?? cannotRun(plan, check, await changedNames(), process.platform));
    const reason = found === null ? null : redact(found, process.env);
    if (!check.ok && reason === null && !signal.aborted && round < ROUNDS) {
      return attempt(round + 1, retryOf(job, tail));
    }
    const unchecked = reason === null ? "check" : "check-not-run";
    const failure = result.stopReason === "no-report" ? "no-report" : unchecked;
    const problem = reason === null ? "failed." : `could not run. ${reason}`;
    const timedOut = signal.aborted && (signal.reason as Error | undefined)?.name === "TimeoutError";
    const exit = { ...check, stderr: check.errors, timedOut };
    return {
      failure: check.ok ? null : failure,
      stopReason: !check.ok && failure === "no-report" ? failure : null,
      report: `${result.report}\n\nCheck "${redact(job.check, process.env)}", attempt ${round}: ${check.ok ? "passed" : problem}`,
      ...(check.ok ? {} : { checkFailure: reached === null ? failureDetails(plan, exit, process.env) : notStarted(reached.step) }),
    };
  };

  const { failure, stopReason, report, checkFailure } = await attempt(1, briefOf(job, isAgain));
  const head = await headOf(copy);
  const { tracked, added } = await changes();
  if (head === base && tracked === "" && added === "") {
    const { isGone, note } = isAgain && failure !== null ? STAYS : await removeCopy(options.folder, root, copy, options.platform);
    return { failure, stopReason, checkFailure, tokens, report: `${report}\n\nNo files were changed.${note}`, place: isGone ? "" : copy };
  }
  const commits = head === base ? [] : [`The agent committed its work in the worktree, up to ${head.slice(0, 12)}.`];
  const files = listed(`${tracked}\n${added.replace(/^(?=.)/gmu, "A\t")}`);
  return { failure, stopReason, checkFailure, tokens, report: [report, "", ...commits, "Changed files:", files].join("\n"), place: copy };
}

async function judge({ job, options, name, brief, temp, signal }: Run): Promise<JobResult> {
  const file = join(options.folder, `${name}.patch`);
  try {
    const seal = await writePatch(await rootOf(job.cwd), job.cwd, job.place, file);
    const patch = readFileSync(file, "utf8");
    if (patch.length > PATCH_LIMIT) {
      return { failure: "setup", stopReason: null, report: "The change is too long to be judged in one piece.", tokens: null, place: job.place };
    }
    return { ...(await read({ job, options, name, brief, temp, signal, onPlace: () => {} }, judgeBrief(job, patch))), seal };
  } finally {
    rmSync(file, { force: true });
  }
}

async function read(run: Run, text: string): Promise<FiledResult> {
  const { job, options, name, brief, signal } = run;
  const own = ownRunner(options.runners, job);
  if (own !== undefined) {
    writeFileSync(brief, text, { mode: 0o600 });
    const result = ownResult(await execute(ownCommand(own, job, brief, name), job.cwd, "", signal, undefined, agentEnvironment(job)), own.report, job.check);
    return signal.aborted ? { ...result, report: `${result.report}\n\nThe stopped run was called ${name}.` } : result;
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
  await makeCommitCopy(root, copy, commit, options.platform);
  onPlace(copy);
  const commitGaps = submodules + (await pointersIn(copy));
  const before = await snapshot(copy, file).catch(() => null);
  const there: Job = { ...job, cwd: join(copy, inside), commit, commitGaps };
  const result = await read({ ...run, job: there }, briefOf(there)).catch(
    (error: unknown): FiledResult => ({ failure: "setup", stopReason: null, report: String(error), tokens: null, place: "" }),
  );
  const changes = await thrownAway(copy, before, file);
  const left = await discardCommitCopy(root, copy, options.platform);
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
    if (modeOf(job) === "run") {
      return await runHere(run);
    }
    if (modeOf(job) === "read" && job.commit !== undefined) {
      return await readCommit(run, job.commit);
    }
    const isOwn = options.runners[job.client] !== undefined;
    if (isOwn && (job.share ?? []).length > 0) {
      throw new Error(`share: ${job.client} has its own command in the config file, which makes the worktree itself, so Whipster cannot link folders into it`);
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
  onPlace: (place: string) => void = () => {},
): () => void {
  const stopped = new AbortController();
  const late = AbortSignal.timeout(options.timeoutMs);
  const name = `whipster-${randomBytes(4).toString("hex")}`;
  let place = job.place;
  const run: Run = {
    job,
    options,
    name,
    brief: join(options.folder, `${name}.md`),
    temp: join(options.folder, `${name}-temp`),
    signal: AbortSignal.any([stopped.signal, late]),
    onPlace: (next) => {
      place = next;
      onPlace(next);
    },
  };
  const complete = ({ file = "", ...result }: FiledResult) => {
    const shown = redact(result.report, process.env);
    const text = late.aborted ? `It ran out of time.\n\n${shown}` : shown;
    const full = job.judges ? text : withFile(text, file);
    const hide = (value: string) => (job.token === undefined ? value : value.replaceAll(job.token, "***"));
    const report = hide(full);
    const failed = result.checkFailure;
    const safe = { ...result, report, ...(failed === undefined ? {} : { checkFailure: { ...failed, step: hide(failed.step), output: hide(failed.output) } }) };
    finish(late.aborted ? { ...safe, failure: "timeout", stopReason: "timeout" } : safe);
  };
  perform(run).then(
    complete,
    (error: unknown) => complete({ failure: "setup", stopReason: null, report: String(error), tokens: null, place }),
  );
  return () => stopped.abort();
}

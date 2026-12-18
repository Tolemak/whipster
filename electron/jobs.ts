import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as schedule } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import type { Failure } from "../src/core/history.ts";
import { asObject, asString, type JsonObject } from "../src/core/json.ts";
import { canonical, isInside } from "../src/core/policy.ts";
import { briefOf, defaultCommand, judgeBrief, ownCommand, retryOf, type Job, type JobResult, type Runners } from "../src/core/runners.ts";

const OUTPUT_LIMIT = 200_000;
const PATCH_LIMIT = 60_000;
const TAIL = 3000;
const LISTED = 40;
const ROUNDS = 2;
const GIT_LIMIT_MS = 60_000;
const KILL_GRACE_MS = 1000;
const REMOVAL = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const;
const applying = new Map<string, Promise<string>>();
const IS_WINDOWS = process.platform === "win32";
const LIMIT_WORDS = /rate[ _-]?limit|usage limit|hit your limit|quota exceeded|too many requests/iu;
const TOKENS = /tokens used:?\s+(\d[\d\s.,]*)/giu;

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

interface Run {
  readonly job: Job;
  readonly options: JobOptions;
  readonly name: string;
  readonly brief: string;
  readonly temp: string;
  readonly signal: AbortSignal;
  readonly onPlace: (place: string) => void;
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || (IS_WINDOWS && child.exitCode !== null)) {
    return;
  }
  if (IS_WINDOWS) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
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
  extra: NodeJS.ProcessEnv = {},
): Promise<Outcome> {
  if (signal.aborted) {
    return Promise.resolve({ ok: false, stdout: "", stderr: "" });
  }
  return new Promise((resolve) => {
    const options = { cwd, env: { ...environment(temp), ...extra }, windowsHide: true, detached: !IS_WINDOWS };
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

function reportOf({ stdout, stderr }: Outcome): string {
  return stdout.trim() || stderr.trim();
}

function tokensOf({ stdout, stderr }: Outcome): number | null {
  const found = Array.from(`${stdout}\n${stderr}`.matchAll(TOKENS)).at(-1)?.[1]?.split(/[\r\n]/u)[0];
  return found === undefined ? null : Number(found.replace(/\D/gu, ""));
}

function failureOf(outcome: Outcome): Failure | null {
  if (outcome.ok) {
    return null;
  }
  return LIMIT_WORDS.test(`${outcome.stdout.slice(-TAIL)}\n${outcome.stderr}`) ? "limit" : "agent";
}

function summaryOf(stdout: string): JsonObject {
  try {
    return asObject(JSON.parse(stdout));
  } catch {
    return {};
  }
}

function ownResult(outcome: Outcome, fields: readonly string[]): JobResult {
  const summary = summaryOf(outcome.stdout);
  const path = fields.map((field) => asString(summary[field])).find((value) => value !== "") ?? "";
  const isChecked = !outcome.ok && summary.tests === "fail" && asString(summary.limit) === "";
  const failure = !outcome.ok && asString(summary.limit) !== "" ? "limit" : failureOf(outcome);
  let report = reportOf(outcome);
  try {
    report = readFileSync(path, "utf8").trim() || report;
  } catch {
    report = reportOf(outcome);
  }
  return {
    failure: isChecked ? "check" : failure,
    report,
    tokens: typeof summary.tokens === "number" ? summary.tokens : tokensOf(outcome),
    place: summary.removed === true ? "" : asString(summary.worktree),
  };
}

async function git(cwd: string, args: readonly string[], extra?: NodeJS.ProcessEnv): Promise<string> {
  const { ok, stdout, stderr } = await execute(["git", "-C", cwd, ...args], cwd, "", AbortSignal.timeout(GIT_LIMIT_MS), undefined, extra);
  if (!ok) {
    throw new Error(stderr.trim());
  }
  return stdout.trim();
}

const rootOf = (folder: string) => git(folder, ["rev-parse", "--show-toplevel"]);
const headOf = (folder: string) => git(folder, ["rev-parse", "HEAD"]);

const sharedOf = async (folder: string) => canonical(await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));

async function baseOf(root: string, copy: string): Promise<string> {
  const first = (await git(copy, ["log", "--walk-reflogs", "--format=%H", "HEAD"]).catch(() => "")).split("\n").at(-1);
  return first || git(root, ["merge-base", await headOf(root), await headOf(copy)]);
}

async function snapshot(place: string, file: string, base?: string, inside = ""): Promise<string> {
  const index = await git(place, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  const draft = { GIT_INDEX_FILE: `${file}.index` };
  if (inside === "" && existsSync(index)) {
    copyFileSync(index, draft.GIT_INDEX_FILE);
  }
  try {
    if (inside !== "" && base !== undefined) {
      await git(place, ["read-tree", base], draft);
    }
    await git(place, ["--literal-pathspecs", "add", "--all", "--", inside || "."], draft);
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
  await git(place, ["diff", "--binary", "--no-color", "--no-ext-diff", `--output=${file}`, base, tree]);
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

async function deleteCopy(root: string, place: string, ...flags: readonly string[]): Promise<boolean> {
  const record = await git(place, ["rev-parse", "--absolute-git-dir"]).catch(() => "");
  try {
    await git(root, ["worktree", "remove", ...flags, place]);
    return true;
  } catch {
    if (record === "" || existsSync(record)) {
      return false;
    }
    return removeEmptyFolders(place);
  }
}

async function makeCopy(root: string, copy: string): Promise<void> {
  if (existsSync(copy)) {
    throw new Error(`${copy} already exists`);
  }
  try {
    await git(root, ["worktree", "add", "--detach", copy, "HEAD"]);
  } catch (error) {
    const remove = () => git(root, ["worktree", "remove", "--force", copy]);
    try {
      await remove();
    } catch {
      await rm(copy, REMOVAL).catch(() => {});
      await remove().catch(() => {});
    }
    throw error;
  }
}

async function removeCopy(folder: string, root: string, place: string): Promise<boolean> {
  return isInside(place, folder) && deleteCopy(root, place);
}

async function retireCopy(folder: string, root: string, place: string, file: string, tree: string): Promise<string> {
  const kept = (path: string) => ` The worktree stays in ${path}`;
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
  if (current === tree) {
    return (await deleteCopy(root, moved, "--force")) ? "" : kept(moved);
  }
  const warning = current === null ? " Could not verify the files." : " Files changed after the patch was taken or outside the task folder.";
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
): Promise<string> {
  const root = await rootOf(cwd);
  const file = join(folder, `change-${randomBytes(4).toString("hex")}.patch`);
  mkdirSync(folder, { recursive: true });
  const found = await writePatch(root, cwd, place, file);
  if (seal !== undefined && seal !== found) {
    rmSync(file, { force: true });
    throw new Error("the files changed after they were judged");
  }
  if (verdict === "accept") {
    try {
      await applyPatch(root, file);
    } finally {
      rmSync(file, { force: true });
    }
  }
  const left = await retireCopy(folder, root, place, file, found);
  return verdict === "accept"
    ? `The change is now in ${root}, not committed.${left}`
    : `The change was put aside. You can bring it back with: git apply "${file}"${left}`;
}

function listed(lines: string): string {
  const all = lines.split("\n").filter((line) => line !== "");
  return [...all.slice(0, LISTED), ...(all.length > LISTED ? [`and ${all.length - LISTED} more`] : [])].join("\n");
}

async function change(run: Run): Promise<JobResult> {
  const { job, options, name, onPlace } = run;
  const root = await rootOf(job.cwd);
  if (job.notes !== "" && job.place !== "" && isInside(job.place, options.folder)) {
    onPlace(job.place);
    return changeIn(job.place, root, true, run);
  }
  const copy = join(options.folder, name);
  await makeCopy(root, copy);
  onPlace(copy);
  try {
    return await changeIn(copy, root, false, run);
  } catch (error) {
    const isUntouched = await baseOf(root, copy).then(async (base) => base === (await headOf(copy)), () => false);
    if (isUntouched && (await removeCopy(options.folder, root, copy))) {
      onPlace("");
    }
    throw error;
  }
}

async function changeIn(copy: string, root: string, isAgain: boolean, { job, options, brief, temp, signal }: Run): Promise<JobResult> {
  const inside = await git(job.cwd, ["rev-parse", "--show-prefix"]);
  const base = await baseOf(root, copy);
  const cwd = join(copy, inside);
  let tokens: number | null = null;

  const attempt = async (round: number, text: string): Promise<Pick<JobResult, "failure" | "report">> => {
    writeFileSync(brief, text);
    const outcome = await execute(defaultCommand(job, brief), cwd, text, signal, temp);
    const spent = tokensOf(outcome);
    tokens = spent === null ? tokens : (tokens ?? 0) + spent;
    const report = reportOf(outcome);
    if (!outcome.ok || signal.aborted) {
      return { failure: failureOf(outcome) ?? "agent", report };
    }
    const check = await execute(job.check, cwd, "", signal, temp);
    const tail = `${check.stdout}\n${check.stderr}`.trim().slice(-TAIL);
    if (!check.ok && !signal.aborted && round < ROUNDS) {
      return attempt(round + 1, retryOf(job, tail));
    }
    const verdict = check.ok ? "passed" : `failed:\n${tail}`;
    return { failure: check.ok ? null : "check", report: `${report}\n\nCheck "${job.check}", attempt ${round}: ${verdict}` };
  };

  const { failure, report } = await attempt(1, briefOf(job, isAgain));
  const head = await headOf(copy);
  const tracked = await git(copy, ["diff", "--name-status", base]);
  const added = await git(copy, ["ls-files", "--others", "--exclude-standard"]);
  if (head === base && tracked === "" && added === "") {
    const isGone = !(isAgain && failure !== null) && (await removeCopy(options.folder, root, copy));
    return { failure, tokens, report: `${report}\n\nNo files were changed.`, place: isGone ? "" : copy };
  }
  const commits = head === base ? [] : [`The agent committed its work in the worktree, up to ${head.slice(0, 12)}.`];
  const files = listed(`${tracked}\n${added.replace(/^(?=.)/gmu, "A\t")}`);
  return { failure, tokens, report: [report, "", ...commits, "Changed files:", files].join("\n"), place: copy };
}

async function judge({ job, options, name, brief, temp, signal }: Run): Promise<JobResult> {
  const file = join(options.folder, `${name}.patch`);
  try {
    const seal = await writePatch(await rootOf(job.cwd), job.cwd, job.place, file);
    const patch = readFileSync(file, "utf8");
    if (patch.length > PATCH_LIMIT) {
      return { failure: "setup", report: "The change is too long to be judged in one piece.", tokens: null, place: job.place };
    }
    return { ...(await read({ job, options, name, brief, temp, signal, onPlace: () => {} }, judgeBrief(job, patch))), seal };
  } finally {
    rmSync(file, { force: true });
  }
}

async function read({ job, options, name, brief, temp, signal }: Run, text: string): Promise<JobResult> {
  writeFileSync(brief, text, { mode: 0o600 });
  const own = options.runners[job.client];
  if (own !== undefined) {
    const result = ownResult(await execute(ownCommand(own, job, brief, name), job.cwd, "", signal), own.report);
    return signal.aborted ? { ...result, report: `${result.report}\n\nThe stopped run was called ${name}.` } : result;
  }
  const outcome = await execute(defaultCommand(job, brief), job.cwd, text, signal, temp);
  return { failure: failureOf(outcome), report: reportOf(outcome), tokens: tokensOf(outcome), place: "" };
}

async function perform(run: Run): Promise<JobResult> {
  const { job, options, brief, temp } = run;
  mkdirSync(temp, { recursive: true });
  try {
    if (job.judges) {
      return await judge(run);
    }
    return job.check !== "" && options.runners[job.client] === undefined ? await change(run) : await read(run, briefOf(job));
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
  perform(run).then(
    (result) => finish(late.aborted ? { ...result, failure: "timeout", report: `It ran out of time.\n\n${result.report}` } : result),
    (error: unknown) => finish({ failure: "setup", report: String(error), tokens: null, place }),
  );
  return () => stopped.abort();
}

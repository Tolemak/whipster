import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as schedule } from "node:timers";
import type { Failure } from "../src/core/history.ts";
import { asObject, asString, type JsonObject } from "../src/core/json.ts";
import { canonical, isInside } from "../src/core/policy.ts";
import {
  briefOf,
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

const OUTPUT_LIMIT = 200_000;
const PATCH_LIMIT = 60_000;
const TAIL = 3000;
const LISTED = 40;
const ROUNDS = 2;
const GIT_LIMIT_MS = 60_000;
const KILL_GRACE_MS = 1000;
const applying = new Map<string, Promise<string>>();
const IS_WINDOWS = process.platform === "win32";
const LIMIT_WORDS = /rate[ _-]?limit|usage limit|hit your limit|quota exceeded|too many requests/iu;
const TOKENS = /tokens used:?\s+(\d[\d\s.,]*)/giu;
const SHARED_FILE = "whipster-shared";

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

const sharedList = async (copy: string) => join(await git(copy, ["rev-parse", "--path-format=absolute", "--git-dir"]), SHARED_FILE);

async function sharedIn(copy: string): Promise<readonly string[]> {
  try {
    return readFileSync(await sharedList(copy), "utf8").split("\n").filter((path) => path !== "");
  } catch {
    return [];
  }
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
  const share = job.share ?? [];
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

async function unlinkShared(copy: string): Promise<void> {
  for (const path of await sharedIn(copy)) {
    const target = join(copy, path);
    if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
      rmSync(target);
    }
  }
}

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
  await git(place, ["diff", "--binary", "--no-color", "--no-ext-diff", `--output=${file}`, base, tree]);
  return tree;
}

async function removeCopy(folder: string, root: string, place: string): Promise<boolean> {
  if (!isInside(place, folder)) {
    return false;
  }
  return unlinkShared(place).then(() => git(root, ["worktree", "remove", place])).then(
    () => true,
    () => false,
  );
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
    return unlinkShared(moved)
      .then(() => git(root, ["worktree", "remove", "--force", moved]))
      .then(() => "", () => kept(moved));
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

async function change({ job, options, name, brief, temp, signal, onPlace }: Run): Promise<JobResult> {
  const root = await rootOf(job.cwd);
  const inside = await git(job.cwd, ["rev-parse", "--show-prefix"]);
  const isAgain = job.notes !== "" && job.place !== "" && isInside(job.place, options.folder);
  const copy = isAgain ? job.place : join(options.folder, name);
  await checkShared(job);
  if (!isAgain) {
    await git(root, ["worktree", "add", "--detach", copy, "HEAD"]);
  }
  onPlace(copy);
  await linkShared(job, copy, inside);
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
  const shared = await sharedIn(copy);
  const tracked = withoutShared(shared, await git(copy, ["diff", "--name-status", base]));
  const added = withoutShared(shared, await git(copy, ["ls-files", "--others", "--exclude-standard"]));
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
  const own = ownRunner(options.runners, job);
  if (own !== undefined) {
    const result = ownResult(await execute(ownCommand(own, job, brief, name), job.cwd, "", signal), own.report);
    return signal.aborted ? { ...result, report: `${result.report}\n\nThe stopped run was called ${name}.` } : result;
  }
  const outcome = await execute(defaultCommand(job, brief), job.cwd, text, signal, temp);
  return { failure: failureOf(outcome), report: reportOf(outcome), tokens: tokensOf(outcome), place: "" };
}

function filesIn(folder: string): string {
  const all = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return listed(all.map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1).replaceAll("\\", "/")).join("\n"));
}

async function runHere(run: Run): Promise<JobResult> {
  const { job } = run;
  const output = join(job.cwd, job.output ?? "");
  const isGit = await rootOf(job.cwd).then(
    () => true,
    () => false,
  );
  if (isGit && !(await isIgnored(job.cwd, `${(job.output ?? "").replace(/[\\/]+$/u, "")}/`))) {
    throw new Error(`output: ${job.output} must be a folder that Git ignores, so results never mix with the project's files`);
  }
  mkdirSync(output, { recursive: true });
  const state = (tag: string) => (isGit ? snapshot(job.cwd, join(run.options.folder, `${run.name}-${tag}`)).catch(() => "") : Promise.resolve(""));
  const before = await state("before");
  const result = await read(run, briefOf({ ...job, output }));
  const after = await state("after");
  const changed = before === "" || after === "" || before === after ? "" : await git(job.cwd, ["diff", "--name-only", before, after]).catch(() => "");
  const files = filesIn(output);
  return {
    ...result,
    report: [
      result.report,
      "",
      `Results are in ${output}:`,
      files || "(no files)",
      ...(changed === "" ? [] : ["", "Project files changed while it ran, by this agent or someone else:", listed(changed)]),
    ].join("\n"),
  };
}

async function perform(run: Run): Promise<JobResult> {
  const { job, options, brief, temp } = run;
  mkdirSync(temp, { recursive: true });
  try {
    if (job.judges) {
      return await judge(run);
    }
    if (modeOf(job) === "run") {
      return await runHere(run);
    }
    const isOwn = options.runners[job.client] !== undefined;
    if (isOwn && (job.share ?? []).length > 0) {
      throw new Error(`share: ${job.client} has its own command in the config file, which makes the worktree itself, so Whipster cannot link folders into it`);
    }
    return job.check !== "" && !isOwn ? await change(run) : await read(run, briefOf(job));
  } finally {
    rmSync(brief, { force: true });
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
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

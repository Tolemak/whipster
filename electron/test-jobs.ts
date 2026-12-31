import { spawn } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from "vitest";
import type { Job, JobResult, Runners } from "../src/core/runners.ts";
import { startJob } from "./jobs.ts";
import { GIT_SETUP_MS, gitIn, makeHome, removeHome } from "./test-home.ts";

export const GIT_TIMEOUT = { timeout: 120_000 };
export const JOB: Job = { id: "1", client: "codex", cwd: "", text: "Fix the cart", check: "", place: "", notes: "", judges: false };
export const LINK_TYPE = process.platform === "win32" ? "junction" : "dir";

export let home: string;
export let shop: string;

export const git = (...args: string[]) => gitIn(shop, args);

export function fakeAgent(client: string, code: string): void {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, `${client}.mjs`), code);
  writeFileSync(join(bin, `${client}.cmd`), `@node "%~dp0${client}.mjs" %*\r\n`);
  writeFileSync(join(bin, client), `#!/bin/sh\nexec node "$(dirname "$0")/${client}.mjs" "$@"\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
}

export function fakeCodex(code: string): void {
  fakeAgent("codex", code);
}

export function commit(message: string): void {
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", message);
}

type GitCall = (program: string, args: readonly string[]) => readonly [string, readonly string[]];

export async function onGitCall(action: string, change: GitCall): Promise<void> {
  const processes = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  vi.mocked(spawn).mockImplementation((program, args, options) => {
    const isMeant = Array.isArray(args) && args.includes("worktree") && args.includes(action);
    const [file, words] = isMeant ? change(program, args) : [program, args];
    return processes.spawn(file, words, options);
  });
}

const started = new Map<() => void, Promise<void>>();

export const start: typeof startJob = (job, options, finish, onPlace) => {
  const ended = Promise.withResolvers<void>();
  const report = (result: JobResult) => {
    finish(result);
    ended.resolve();
  };
  const stop = startJob(job, options, report, onPlace);
  started.set(stop, ended.promise);
  return stop;
};

async function stopAll(): Promise<void> {
  const ended = Array.from(started.values());
  started.forEach((_ended, stop) => stop());
  started.clear();
  await Promise.all(ended);
}

export function perform(job: Partial<Job>, runners: Runners = {}, timeoutMs = 50_000, platform = process.platform, checkTimeoutMs = timeoutMs): Promise<JobResult> {
  return new Promise((resolve) => {
    start({ ...JOB, cwd: shop, ...job }, { folder: join(home, "runs"), runners, timeoutMs, checkTimeoutMs, platform }, resolve);
  });
}

export const performOnWindows = (job: Partial<Job>) => perform(job, {}, 50_000, "win32");

export const gate = () => join(home, "gate");
const programs = () => join(home, "programs");

export const gated = () => `
  const { appendFileSync, existsSync } = require("fs");
  const record = (pid) => appendFileSync(${JSON.stringify(programs())}, pid + "\\n");
  const isOver = () => existsSync(${JSON.stringify(gate())}) || !existsSync(${JSON.stringify(home)});
  const endInTime = () => setTimeout(() => process.exit(0), 60000);
`;

export function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

export async function endPrograms(): Promise<void> {
  writeFileSync(gate(), "");
  const recorded = () => (existsSync(programs()) ? readFileSync(programs(), "utf8").trim().split("\n").map(Number) : []);
  await vi.waitFor(() => {
    const seen = recorded();
    expect(seen.filter(isRunning), "programs that this test started still run").toEqual([]);
    expect(recorded(), "a program started another one meanwhile").toEqual(seen);
  }, { timeout: 10_000 });
}

export function setUpJobs(): void {
  let template: string;

  beforeAll(() => {
    template = makeHome("template");
    shop = template;
    git("init", "-q", "--template=");
    writeFileSync(join(shop, "cart.txt"), "old");
    commit("start");
  }, GIT_SETUP_MS);

  afterAll(() => removeHome(template));

  beforeEach(() => {
    home = makeHome("jobs");
    shop = join(home, "shop");
    cpSync(template, shop, { recursive: true });
  });

  afterEach(async () => {
    vi.resetAllMocks();
    await stopAll();
    vi.unstubAllEnvs();
    await removeHome(home);
  });
}

export function setUpLinks() {
  const outside = () => join(home, "outside");
  const linksAtRemoval: boolean[] = [];

  beforeEach(async () => {
    linksAtRemoval.length = 0;
    mkdirSync(outside());
    writeFileSync(join(outside(), "photo.txt"), "photo");
    writeFileSync(join(shop, ".gitignore"), "node_modules/\n");
    commit("ignore");
    await onGitCall("remove", (program, args) => {
      const link = join(args.at(-1) ?? "", "node_modules", "deep", "linked");
      linksAtRemoval.push(lstatSync(link, { throwIfNoEntry: false }) !== undefined);
      return [program, args];
    });
  });

  const linking = (more: string) => `
    import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
    mkdirSync("node_modules/deep", { recursive: true });
    symlinkSync(${JSON.stringify(outside())}, "node_modules/deep/linked", "${LINK_TYPE}");
    ${more}
  `;

  return { outside, linksAtRemoval, linking };
}

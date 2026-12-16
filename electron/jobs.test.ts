import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, JobResult, Runners } from "../src/core/runners.ts";
import { settleChange, startJob } from "./jobs.ts";

let home: string;
let shop: string;
const SLOW_MS = 60_000;
const JOB: Job = { id: "1", client: "codex", cwd: "", text: "Fix the cart", check: "", place: "", notes: "", judges: false };
const git = (...args: string[]) => execFileSync("git", ["-C", shop, ...args], { encoding: "utf8" });

function fakeCodex(code: string): void {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "codex.mjs"), code);
  writeFileSync(join(bin, "codex.cmd"), '@node "%~dp0codex.mjs" %*\r\n');
  writeFileSync(join(bin, "codex"), '#!/bin/sh\nexec node "$(dirname "$0")/codex.mjs" "$@"\n', { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
}

function perform(job: Partial<Job>, runners: Runners = {}, timeoutMs = 20_000): Promise<JobResult> {
  return new Promise((resolve) => {
    startJob({ ...JOB, cwd: shop, ...job }, { folder: join(home, "runs"), runners, timeoutMs }, resolve);
  });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "whipster-jobs-"));
  shop = join(home, "shop");
  mkdirSync(shop);
  git("init", "-q");
  writeFileSync(join(shop, "cart.txt"), "old");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "start");
}, SLOW_MS);

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}, SLOW_MS);

describe("background jobs", { timeout: SLOW_MS }, () => {
  it("reads without a check and cleans up its notes", async () => {
    fakeCodex('process.stdin.on("data", (d) => console.log("asked:", String(d).split("\\n")[0], process.env.WHIPSTER_RUN));');
    expect(await perform({})).toEqual({ failure: null, report: "asked: Fix the cart 1", tokens: null, place: "" });
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  it("changes files in a separate worktree and tries again when the check fails", async () => {
    fakeCodex(`
      import { existsSync, writeFileSync } from "node:fs";
      writeFileSync("cart.txt", existsSync("tried") ? "good" : "bad");
      writeFileSync("tried", "");
      console.log("done");
    `);
    const check = "node -e \"process.exit(require('fs').readFileSync('cart.txt','utf8')==='good'?0:1)\"";
    const { failure, report, place } = await perform({ check });
    expect(failure).toBeNull();
    expect(report).toContain("attempt 2: passed");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
    expect(readdirSync(join(home, "runs"))).toHaveLength(1);
    expect(report).toContain("M\tcart.txt\nA\ttried");
    expect(readFileSync(join(place, "cart.txt"), "utf8")).toBe("good");
  });

  it("reports a failed check and removes an unchanged worktree", async () => {
    fakeCodex('console.log("nothing to do");');
    const { failure, report } = await perform({ check: "node -e \"console.log('1 failed');process.exit(1)\"" });
    expect(failure).toBe("check");
    expect(report).toContain("1 failed");
    expect(report).toContain("No files were changed");
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  it("fails clearly when the agent fails or the folder is not a repository", async () => {
    fakeCodex('console.error("You hit your limit\\ntokens used\\n26 386");process.exit(3);');
    expect(await perform({})).toMatchObject({ failure: "limit", tokens: 26_386 });
    expect((await perform({ check: "npm test" })).report).toContain("hit your limit");
    expect(await perform({ check: "npm test", cwd: home })).toMatchObject({ failure: "setup", report: expect.stringContaining("not a git repository") });
  });

  it("uses the user's own command and reads the report it names", async () => {
    const tool = join(home, "own.mjs");
    const file = join(home, "report.md");
    writeFileSync(file, "From a file");
    writeFileSync(tool, 'console.log(JSON.stringify({ file: process.argv[2] }));');
    const command = [process.execPath, tool, file];
    expect((await perform({}, { codex: { read: command, edit: command, report: ["nope", "file"] } })).report).toBe("From a file");
    expect((await perform({}, { codex: { read: command, edit: command, report: ["nope"] } })).report).toContain("report.md");
    const missing = ["whipster-no-such-tool"];
    expect((await perform({}, { codex: { read: missing, edit: missing, report: [] } })).failure).toBe("agent");
    const summary = (value: object, code = 0) => {
      writeFileSync(tool, `console.log(${JSON.stringify(JSON.stringify(value))});process.exit(${code});`);
      return perform({}, { codex: { read: command, edit: command, report: [] } });
    };
    expect(await summary({ tokens: 12, worktree: "C:/copy" })).toMatchObject({ failure: null, tokens: 12, place: "C:/copy" });
    expect(await summary({ worktree: "C:/copy", removed: true })).toMatchObject({ place: "" });
    expect(await summary({ limit: "until 5pm", tests: "fail" }, 3)).toMatchObject({ failure: "limit" });
    expect(await summary({ tests: "fail" }, 2)).toMatchObject({ failure: "check" });
  });

  it("stops the agent on request and after the time limit", async () => {
    const mark = join(home, "survived");
    fakeCodex(`setTimeout(() => (await import("node:fs")).writeFileSync(${JSON.stringify(mark)}, ""), 2500);`.replace("() =>", "async () =>"));
    expect((await perform({}, {}, 600)).report).toContain("ran out of time");
    const finish = vi.fn<(result: JobResult) => void>();
    const stop = startJob(
      { ...JOB, cwd: shop },
      { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 },
      finish,
    );
    setTimeout(stop, 500);
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1), 5000);
    expect(finish.mock.calls[0]?.[0].failure).toBe("agent");
    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect(existsSync(mark)).toBe(false);
  });

  it("does not start the agent when it is stopped while the worktree is made", async () => {
    const mark = join(home, "started");
    fakeCodex(`import { writeFileSync } from "node:fs";writeFileSync(${JSON.stringify(mark)}, "");`);
    await new Promise<JobResult>((resolve) => {
      const stop = startJob({ ...JOB, cwd: shop, check: "npm test" }, { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 }, resolve);
      setTimeout(stop, 5);
    });
    expect(existsSync(mark)).toBe(false);
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  describe("a finished change", () => {
    const check = "node --version";
    const work = `
      import { appendFileSync, writeFileSync } from "node:fs";
      import { execFileSync } from "node:child_process";
      appendFileSync("cart.txt", " and new");
      writeFileSync("menu.txt", "menu");
      execFileSync("git", ["add", "cart.txt"]);
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "work"]);
      console.log("done");
    `;
    const settle = (place: string, verdict: "accept" | "reject") => settleChange(join(home, "runs"), shop, place, verdict);

    it("keeps work that the agent committed and brings it in without a commit", async () => {
      fakeCodex(work);
      const { failure, report, place } = await perform({ check });
      expect(failure).toBeNull();
      expect(report).toContain("The agent committed its work");
      expect(report).toContain("M\tcart.txt\nA\tmenu.txt");
      expect(await settle(place, "accept")).toContain("not committed");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old and new");
      expect(readFileSync(join(shop, "menu.txt"), "utf8")).toBe("menu");
      expect(git("rev-list", "--count", "HEAD").trim()).toBe("1");
      expect(readdirSync(join(home, "runs"))).toEqual([]);
    });

    it("touches nothing when the change does not fit any more", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      writeFileSync(join(shop, "cart.txt"), "something else");
      await expect(settle(place, "accept")).rejects.toThrow("cart.txt");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("something else");
      expect(existsSync(join(shop, "menu.txt"))).toBe(false);
      expect(existsSync(join(place, "menu.txt"))).toBe(true);
    });

    it("is refused when it changed after it was judged or is not a worktree of the project", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      fakeCodex('console.log("VERDICT: accept");');
      const status = () => execFileSync("git", ["-C", place, "status", "--porcelain"], { encoding: "utf8" });
      const before = status();
      const { seal } = await perform({ place, judges: true });
      expect(status()).toBe(before);
      writeFileSync(join(place, "late.txt"), "late");
      await expect(settleChange(join(home, "runs"), shop, place, "accept", seal)).rejects.toThrow("after they were judged");
      expect(existsSync(join(shop, "menu.txt"))).toBe(false);
      rmSync(join(place, "late.txt"));
      writeFileSync(join(shop, "mine.txt"), "mine");
      await expect(settle(shop, "reject")).rejects.toThrow("not a separate worktree");
      expect(git("diff", "--cached", "--name-only")).toBe("");
      expect(await settleChange(join(home, "runs"), shop, place, "accept", seal)).toContain("not committed");
    });

    it("brings in only the task's change after the project moves to an older branch", async () => {
      git("branch", "older");
      writeFileSync(join(shop, "unrelated.txt"), "other work");
      git("add", "-A");
      git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "unrelated");
      fakeCodex(work);
      const { place } = await perform({ check });
      git("checkout", "-q", "older");
      await settle(place, "accept");
      expect(readFileSync(join(shop, "menu.txt"), "utf8")).toBe("menu");
      expect(existsSync(join(shop, "unrelated.txt"))).toBe(false);
    });

    it("leaves a patch behind when it is rejected", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      const [, file = ""] = /git apply "(.+)"/u.exec(await settle(place, "reject")) ?? [];
      expect(existsSync(place)).toBe(false);
      git("apply", file);
      expect(readFileSync(join(shop, "menu.txt"), "utf8")).toBe("menu");
    });

    it("goes back to the same worktree with notes", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      fakeCodex('process.stdin.on("data", (d) => console.log(String(d)));');
      const again = await perform({ check, place, notes: "Add prices" });
      expect(again.place).toBe(place);
      expect(again.report).toContain("is already in this folder. It was sent back with these notes:\nAdd prices");
      expect(again.report).toContain("menu.txt");
    });

    it("can be shown to another agent, unless it is too long", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      fakeCodex('process.stdin.on("data", (d) => console.log(String(d)));');
      const judged = await perform({ place, judges: true });
      expect(judged.report).toContain("+old and new");
      writeFileSync(join(place, "long.txt"), "x\n".repeat(40_000));
      expect(await perform({ place, judges: true })).toMatchObject({ failure: "setup", place });
      expect(readdirSync(join(home, "runs"))).toHaveLength(1);
    });
  });
});

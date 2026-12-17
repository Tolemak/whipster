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

  it("links ignored folders into the worktree and never takes or removes them", async () => {
    writeFileSync(join(shop, ".gitignore"), "var/\n.venv/\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "ignore");
    mkdirSync(join(shop, "var", "prices"), { recursive: true });
    writeFileSync(join(shop, "var", "prices", "btc.csv"), "1,2");
    mkdirSync(join(shop, ".venv"));
    fakeCodex(`
      import { readFileSync, writeFileSync } from "node:fs";
      writeFileSync("cart.txt", readFileSync("var/prices/btc.csv", "utf8"));
      writeFileSync("var/prices/note.txt", "seen");
      console.log("done");
    `);
    const check = "node -e \"process.exit(require('fs').existsSync('.venv')?0:1)\"";
    const { failure, report, place } = await perform({ check, share: ["var", ".venv/"] });
    expect(failure).toBeNull();
    expect(report).toMatch(/Changed files:\nM\tcart\.txt$/u);
    expect(await settleChange(join(home, "runs"), shop, place, "accept")).toContain("not committed");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("1,2");
    expect(readdirSync(join(shop, "var", "prices")).toSorted()).toEqual(["btc.csv", "note.txt"]);
    expect(existsSync(place)).toBe(false);
    git("status", "--porcelain").split("\n").forEach((line) => expect(line).not.toMatch(/var|venv/u));
    fakeCodex('console.log("nothing");');
    expect(await perform({ check: "node -e 0", share: ["var"] })).toMatchObject({ failure: null, place: "" });
    expect(readFileSync(join(shop, "var", "prices", "btc.csv"), "utf8")).toBe("1,2");
  });

  it("links only folders that Git ignores", async () => {
    mkdirSync(join(shop, "src"));
    fakeCodex('console.log("nothing");');
    const [inside, missing] = await Promise.all(["src", "missing"].map((path) => perform({ check: "node -e 0", share: [path] })));
    expect(inside).toMatchObject({ failure: "setup", report: expect.stringContaining("share: src must be") });
    expect(missing).toMatchObject({ failure: "setup", report: expect.stringContaining("share: missing must be") });
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  it("runs commands in the real folder and writes results only where it may", async () => {
    writeFileSync(join(shop, ".gitignore"), "var/\nresults/\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "ignore");
    fakeCodex(`
      import { mkdirSync, writeFileSync } from "node:fs";
      mkdirSync("var/out/deep", { recursive: true });
      writeFileSync("var/out/deep/result.json", "{}");
      writeFileSync("cart.txt", "touched");
      console.log(process.argv.includes("sandbox_workspace_write.network_access=true") ? "with network" : "no network");
    `);
    const { failure, report, place } = await perform({ output: "var/out" });
    expect([failure, place]).toEqual([null, ""]);
    expect(report).toMatch(/^with network\n\nResults are in .+out:\ndeep\/result\.json\n\nProject files changed .+:\ncart\.txt$/su);
    fakeCodex('console.log("calm");');
    expect((await perform({ output: "var/out" })).report).not.toContain("Project files changed");
    const fresh = await Promise.all(["results", "results/"].map((output) => perform({ output })));
    expect(fresh.map(({ failure: reason }) => reason)).toEqual([null, null]);
    expect(await perform({ output: "src" })).toMatchObject({ failure: "setup", report: expect.stringContaining("output: src must be") });
    expect((await perform({ output: "res", cwd: home })).report).toMatch(/calm\n\nResults are in .+res:\n\(no files\)/su);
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
    expect((await perform({}, { codex: { read: command, run: [], edit: command, report: ["nope", "file"] } })).report).toBe("From a file");
    expect((await perform({}, { codex: { read: command, run: [], edit: command, report: ["nope"] } })).report).toContain("report.md");
    const own = { codex: { read: command, run: [], edit: command, report: [] } };
    expect(await perform({ check: "npm test", share: ["var"] }, own)).toMatchObject({ failure: "setup", report: expect.stringContaining("share: codex has its own command") });
    const missing = ["whipster-no-such-tool"];
    expect((await perform({}, { codex: { read: missing, run: [], edit: missing, report: [] } })).failure).toBe("agent");
    const summary = (value: object, code = 0) => {
      writeFileSync(tool, `console.log(${JSON.stringify(JSON.stringify(value))});process.exit(${code});`);
      return perform({}, { codex: { read: command, run: [], edit: command, report: [] } });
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

  it.skipIf(process.platform === "win32")("kills a group that ignores termination before it can finish its work", async () => {
    fakeCodex(`
      import { writeFileSync } from "node:fs";
      process.on("SIGTERM", () => {});
      writeFileSync("ready", "waiting");
      setTimeout(() => writeFileSync("cart.txt", "survived"), 4000);
    `);
    const finished = Promise.withResolvers<JobResult>();
    const stop = startJob({ ...JOB, cwd: shop }, { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 }, finished.resolve);
    await vi.waitFor(() => expect(readFileSync(join(shop, "ready"), "utf8")).toBe("waiting"), 5000);
    stop();
    expect((await finished.promise).failure).toBe("agent");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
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

    function filter(direction: "clean" | "smudge", code: string): void {
      const script = join(home, "filter.mjs");
      writeFileSync(script, `
        import { readFileSync, writeFileSync } from "node:fs";
        const content = readFileSync(0);
        ${code}
        process.stdout.write(content);
      `);
      writeFileSync(join(shop, ".git", "info", "attributes"), "cart.txt filter=cart\n");
      git("config", `filter.cart.${direction === "clean" ? "smudge" : "clean"}`, "cat");
      git("config", `filter.cart.${direction}`, `node "${script.replaceAll("\\", "/")}"`);
      git("config", "filter.cart.required", "true");
    }

    it("judges and accepts only changes under the requested subfolder even when the agent commits outside it", async () => {
      const cwd = join(shop, "app[1]");
      mkdirSync(cwd);
      writeFileSync(join(cwd, "cart.txt"), "inside");
      git("add", "-A");
      git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "app");
      fakeCodex(`
        import { writeFileSync } from "node:fs";
        import { execFileSync } from "node:child_process";
        writeFileSync("../cart.txt", "outside");
        writeFileSync("cart.txt", "inside and new");
        execFileSync("git", ["add", "-A", ".."]);
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "work"]);
        writeFileSync("../extra.txt", "outside");
        writeFileSync("menu.txt", "menu");
      `);
      const { place } = await perform({ check, cwd });
      fakeCodex('process.stdin.pipe(process.stdout);');
      const { report, seal } = await perform({ cwd, place, judges: true });
      expect(report).toContain("+inside and new");
      expect(report).not.toContain("+outside");
      await settleChange(join(home, "runs"), cwd, place, "accept", seal);
      expect(readFileSync(join(cwd, "menu.txt"), "utf8")).toBe("menu");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
      expect(existsSync(join(shop, "extra.txt"))).toBe(false);
    });

    it("keeps and reports a late write in the worktree while the accepted patch is applied", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      const late = join(place, "late.txt");
      filter("smudge", `writeFileSync(${JSON.stringify(late)}, "late work");`);
      const message = await settle(place, "accept");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old and new");
      expect(message).toContain(place);
      expect(message).toContain("changed");
      expect(readFileSync(late, "utf8")).toBe("late work");
    });

    it("accepts one of two competing cart edits and leaves the conflicting patch entirely unapplied", async () => {
      const runs = join(home, "runs");
      const copies = ["first", "second"].map((name) => {
        const place = join(runs, name);
        git("worktree", "add", "-q", "--detach", place, "HEAD");
        writeFileSync(join(place, "cart.txt"), name);
        writeFileSync(join(place, name), name);
        return place;
      });
      filter("clean", 'if (String(content) === "old") await new Promise((resolve) => setTimeout(resolve, 2000));');
      const results = await Promise.allSettled(copies.map((place) => settle(place, "accept")));
      const winner = readFileSync(join(shop, "cart.txt"), "utf8");
      const loser = winner === "first" ? "second" : "first";
      expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(String(results.find((result) => result.status === "rejected")?.reason)).toContain("cart.txt");
      expect(readFileSync(join(shop, winner), "utf8")).toBe(winner);
      expect(existsSync(join(shop, loser))).toBe(false);
      expect(readFileSync(join(runs, loser, "cart.txt"), "utf8")).toBe(loser);
    });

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

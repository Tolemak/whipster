import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, Runners } from "../src/core/runners.ts";
import { startJob } from "./jobs.ts";

let home: string;
let shop: string;
const git = (...args: string[]) => execFileSync("git", ["-C", shop, ...args], { encoding: "utf8" });

function fakeCodex(code: string): void {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "codex.mjs"), code);
  writeFileSync(join(bin, "codex.cmd"), '@node "%~dp0codex.mjs" %*\r\n');
  writeFileSync(join(bin, "codex"), '#!/bin/sh\nexec node "$(dirname "$0")/codex.mjs" "$@"\n', { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
}

function perform(job: Partial<Job>, runners: Runners = {}, timeoutMs = 20_000): Promise<{ ok: boolean; report: string }> {
  return new Promise((resolve) => {
    startJob(
      { id: "1", client: "codex", cwd: shop, text: "Fix the cart", check: "", ...job },
      { folder: join(home, "runs"), runners, timeoutMs },
      (ok, report) => resolve({ ok, report }),
    );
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
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe("background jobs", () => {
  it("reads without a check and cleans up its notes", async () => {
    fakeCodex('process.stdin.on("data", (d) => console.log("asked:", String(d).split("\\n")[0], process.env.WHIPSTER_RUN));');
    expect(await perform({})).toEqual({ ok: true, report: "asked: Fix the cart 1" });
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
    const { ok, report } = await perform({ check });
    expect(ok).toBe(true);
    expect(report).toContain("attempt 2: passed");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
    const copy = join(home, "runs", readdirSync(join(home, "runs"))[0] ?? "");
    expect(readFileSync(join(copy, "cart.txt"), "utf8")).toBe("good");
  });

  it("reports a failed check and removes an unchanged worktree", async () => {
    fakeCodex('console.log("nothing to do");');
    const { ok, report } = await perform({ check: "node -e \"console.log('1 failed');process.exit(1)\"" });
    expect(ok).toBe(false);
    expect(report).toContain("1 failed");
    expect(report).toContain("No files were changed");
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  it("fails clearly when the agent fails or the folder is not a repository", async () => {
    fakeCodex('console.error("limit reached");process.exit(3);');
    expect(await perform({})).toEqual({ ok: false, report: "limit reached" });
    expect((await perform({ check: "npm test" })).report).toContain("limit reached");
    expect((await perform({ check: "npm test", cwd: home })).report).toContain("not a git repository");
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
    expect((await perform({}, { codex: { read: missing, edit: missing, report: [] } })).ok).toBe(false);
  });

  it("stops the agent on request and after the time limit", async () => {
    const mark = join(home, "survived");
    fakeCodex(`setTimeout(() => (await import("node:fs")).writeFileSync(${JSON.stringify(mark)}, ""), 2500);`.replace("() =>", "async () =>"));
    expect((await perform({}, {}, 600)).report).toContain("ran out of time");
    const finish = vi.fn<(ok: boolean, report: string) => void>();
    const stop = startJob(
      { id: "1", client: "codex", cwd: shop, text: "x", check: "" },
      { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 },
      finish,
    );
    setTimeout(stop, 500);
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1), 5000);
    expect(finish.mock.calls[0]?.[0]).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect(existsSync(mark)).toBe(false);
  }, 15_000);
});

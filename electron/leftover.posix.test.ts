import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobResult } from "../src/core/runners.ts";
import { fakeCodex, GIT_TIMEOUT, home, JOB, perform, setUpJobs, shop, start } from "./test-jobs.ts";

setUpJobs();

describe("a child that still holds the output after its parent ended", GIT_TIMEOUT, () => {
  const gate = () => join(home, "gate");
  const pids = () => join(home, "pids");

  beforeEach(() => {
    writeFileSync(join(home, "server.cjs"), `
      const { appendFileSync, existsSync } = require("fs");
      appendFileSync(${JSON.stringify(pids())}, process.pid + "\\n");
      console.log("listening");
      setTimeout(() => console.log("late line"), 700);
      setInterval(() => existsSync(${JSON.stringify(gate())}) && process.exit(0), 50);
      setTimeout(() => process.exit(0), 60000);
    `);
    writeFileSync(join(home, "parent.cjs"), `
      const { existsSync } = require("fs");
      require("child_process").spawn(process.execPath, [${JSON.stringify(join(home, "server.cjs"))}], { stdio: ["ignore", "inherit", "inherit"] });
      const wait = setInterval(() => {
        if (!existsSync(${JSON.stringify(pids())})) return;
        clearInterval(wait);
        console.log("parent done");
        process.exit(Number(process.argv[2]));
      }, 20);
    `);
  });

  afterEach(() => writeFileSync(gate(), ""));

  const agent = (code: number) =>
    fakeCodex(`process.argv[2] = "${code}";await import(${JSON.stringify(join(home, "parent.cjs"))});`);

  const isRunning = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  async function expectNobodyLeft(count: number): Promise<void> {
    const all = readFileSync(pids(), "utf8").trim().split("\n").map(Number);
    expect(all).toHaveLength(count);
    await vi.waitFor(() => expect(all.filter(isRunning)).toEqual([]), 5000);
  }

  it.each([
    { code: 0, failure: null },
    { code: 3, failure: "agent" },
  ])("is ended soon after an agent with exit code $code, which counts, and its late output is kept", async ({ code, failure }) => {
    agent(code);
    const result = await perform({}, {}, 15_000);
    expect(result).toMatchObject({ failure, stopReason: null });
    expect(result.report).toContain("parent done");
    expect(result.report).toContain("late line");
    expect(result.report).not.toContain("could not stop");
    await expectNobodyLeft(1);
  });

  it.each([
    { code: 0, failure: null, tries: 1, output: undefined },
    { code: 4, failure: "check", tries: 2, output: "listening\nparent done\nlate line" },
  ])("is ended soon after a check with exit code $code, which counts", async ({ code, failure, tries, output }) => {
    fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "new");console.log("done");');
    const result = await perform({ check: `node "${join(home, "parent.cjs")}" ${code}` }, {}, 50_000, process.platform, 12_000);
    expect(result.failure).toBe(failure);
    expect(result.report).not.toContain("timed out");
    expect(result.checkFailure?.output.split("\n").sort().join("\n")).toBe(output?.split("\n").sort().join("\n"));
    expect(result.checkFailure?.code ?? 0).toBe(code);
    await expectNobodyLeft(tries);
  });

  it("does not turn a check that ended in time into a late one when its limit passes meanwhile", async () => {
    fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "new");console.log("done");');
    const result = await perform({ check: `node "${join(home, "parent.cjs")}" 0` }, {}, 50_000, process.platform, 2000);
    expect(result).toMatchObject({ failure: null, report: expect.stringContaining("attempt 1: passed") });
    await expectNobodyLeft(1);
  });

  it.each([
    { job: "read", check: "", report: "parent done" },
    { job: "change", check: "node --version", report: "attempt 1: passed" },
  ])("does not turn an agent that ended in time into a late one when the limit of its $job passes meanwhile", async ({ check, report }) => {
    agent(0);
    const result = await perform({ check }, {}, 3000);
    expect(result).toMatchObject({ failure: null, stopReason: null, report: expect.stringContaining(report) });
    expect(result.report).not.toContain("ran out of time");
    await expectNobodyLeft(1);
  });

  it("is ended at once when the job is stopped meanwhile", async () => {
    agent(0);
    const finished = Promise.withResolvers<JobResult>();
    const stop = start({ ...JOB, cwd: shop }, { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 }, finished.resolve);
    await vi.waitFor(() => expect(existsSync(pids())).toBe(true), 15_000);
    stop();
    expect((await finished.promise).failure).toBe("agent");
    await expectNobodyLeft(1);
  });
});

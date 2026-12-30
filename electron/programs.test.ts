import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JobResult } from "../src/core/runners.ts";
import { keepPrograms, leftNote, settleChange } from "./jobs.ts";
import { isSameProgram, ProgramFile, type Program, type System } from "./programs.ts";
import { fakeCodex, GIT_TIMEOUT, home, JOB, perform, setUpJobs, shop, start } from "./test-jobs.ts";
import { isRunning } from "./windows.ts";

setUpJobs();

describe("an agent that outlives Whipster", GIT_TIMEOUT, () => {
  const file = () => join(home, "programs.json");
  const runs = () => join(home, "runs");
  const gate = () => join(home, "gate");
  const starts = () => join(home, "starts");
  const restart = () => keepPrograms(new ProgramFile(file()));
  const startCount = () => (existsSync(starts()) ? readFileSync(starts(), "utf8").length : 0);

  async function startAgent(own = false) {
    fakeCodex(`
      import { appendFileSync, existsSync, writeFileSync } from "node:fs";
      writeFileSync("cart.txt", "new");
      appendFileSync(${JSON.stringify(starts())}, "x");
      const wait = setInterval(() => existsSync(${JSON.stringify(gate())}) && clearInterval(wait), 50);
      console.log("done");
    `);
    restart();
    const finished = Promise.withResolvers<JobResult>();
    const onPlace = vi.fn<(place: string) => void>();
    const place = join(runs(), "sent-back");
    const runners = own ? { codex: { read: [], run: [], edit: ["codex"], report: [] } } : {};
    const job = { ...JOB, cwd: shop, check: "node --version", ...(own ? { place, notes: "Again" } : {}) };
    mkdirSync(place, { recursive: true });
    start(job, { folder: runs(), runners, timeoutMs: 60_000 }, finished.resolve, onPlace);
    await vi.waitFor(() => expect(startCount()).toBe(1), 20_000);
    return { finished: finished.promise, place: own ? place : (onPlace.mock.lastCall?.[0] ?? "") };
  }

  it("keeps its worktree from a new agent and from a decision until it has ended", async () => {
    const { finished, place } = await startAgent();
    expect(leftNote(place)).toBe("");
    restart();
    expect(leftNote(place)).toContain("a program may still run and change the files");
    await expect(settleChange(runs(), shop, place, "accept")).rejects.toThrow("Decide again when it has ended");
    await expect(settleChange(runs(), shop, place, "reject")).rejects.toThrow("Decide again when it has ended");
    const again = await perform({ check: "node --version", place, notes: "Once more" });
    expect(again).toMatchObject({ failure: "setup", place, report: expect.stringContaining("The agent was not started again.") });
    expect(startCount()).toBe(1);
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");

    writeFileSync(gate(), "");
    await finished;
    expect(leftNote(place)).toBe("");
    expect(await settleChange(runs(), shop, place, "accept")).toContain("The change is now in");
  });

  it("keeps the worktree of a change sent back to a command of the user's own", async () => {
    const { finished, place } = await startAgent(true);
    restart();
    const runners = { codex: { read: [], run: [], edit: ["codex"], report: [] } };
    const again = await perform({ check: "node --version", place, notes: "Once more" }, runners, 10_000);
    expect(again).toMatchObject({ failure: "setup", place, report: expect.stringContaining("The agent was not started again.") });
    expect(startCount()).toBe(1);
    writeFileSync(gate(), "");
    await finished;
    expect(leftNote(place)).toBe("");
  });

  it("is forgotten once it ended while Whipster ran", async () => {
    const { finished, place } = await startAgent();
    expect(readFileSync(file(), "utf8")).toContain('"pid"');
    writeFileSync(gate(), "");
    await finished;
    await vi.waitFor(() => expect(JSON.parse(readFileSync(file(), "utf8"))).toEqual({ programs: [] }));
    restart();
    expect(leftNote(place)).toBe("");
  });

  describe("leaves a program that no longer holds the output", () => {
    const hasGroups = process.platform !== "win32";
    const warning = "a program may still run";
    const note = (name: string) => join(home, name);
    const isChildRunning = () => isRunning(Number(readFileSync(note("child"), "utf8")));

    function leaveProgram({ isStubborn = false, detached = false }): void {
      const child = note("child.cjs");
      writeFileSync(child, `
        const { copyFileSync, existsSync, writeFileSync } = require("node:fs");
        if (${isStubborn}) process.on("SIGTERM", () => copyFileSync(${JSON.stringify(file())}, ${JSON.stringify(note("asked"))}));
        setInterval(() => existsSync(${JSON.stringify(gate())}) && process.exit(), 50);
        setTimeout(() => process.exit(), 60000);
        writeFileSync(${JSON.stringify(note("child"))}, String(process.pid));
      `);
      fakeCodex(`
        import { spawn } from "node:child_process";
        import { readFileSync, writeFileSync } from "node:fs";
        const isReady = () => { try { return readFileSync(${JSON.stringify(note("child"))}, "utf8") !== ""; } catch { return false; } };
        writeFileSync("cart.txt", "new");
        const options = { cwd: ${JSON.stringify(home)}, detached: ${detached}, stdio: "ignore" };
        spawn(process.execPath, [${JSON.stringify(child)}], options).unref();
        const wait = setInterval(() => isReady() && clearInterval(wait), 20);
        console.log("done");
      `);
      restart();
    }

    afterEach(async () => {
      writeFileSync(gate(), "");
      await vi.waitUntil(() => !isChildRunning(), 10_000);
    });

    it.each([
      ["ends at once", false],
      ["ignores SIGTERM", true],
    ])("and stops it when it %s, so the change can be accepted", async (_name, isStubborn) => {
      leaveProgram({ isStubborn });
      const { failure, report, place } = await perform({ check: "node --version" });
      expect(failure).toBeNull();
      expect(report).toContain("done");
      expect(report).not.toContain(warning);
      expect(await settleChange(runs(), shop, place, "accept")).toContain("The change is now in");
      expect(isChildRunning()).toBe(!hasGroups);
      const isAsked = isStubborn && hasGroups;
      expect(existsSync(note("asked"))).toBe(isAsked);
      const known = isAsked ? JSON.parse(readFileSync(note("asked"), "utf8")).programs : [{ place }];
      expect(known).toContainEqual(expect.objectContaining({ place }));
    });

    it("and goes on without waiting for it, but remembers it until it has ended", async () => {
      leaveProgram({ isStubborn: true });
      expect(await perform({})).toMatchObject({ failure: null, report: "done" });
      expect(isChildRunning()).toBe(true);
      restart();
      expect(leftNote(shop) !== "").toBe(hasGroups);
      if (!hasGroups) {
        writeFileSync(gate(), "");
      }
      await vi.waitFor(() => expect(isChildRunning()).toBe(false), 10_000);
      expect(leftNote(shop)).toBe("");
    });

    it("and does not touch it when it detached itself", async () => {
      leaveProgram({ detached: true });
      const { failure, report, place } = await perform({ check: "node --version" });
      expect(failure).toBeNull();
      expect(report).not.toContain(warning);
      expect(await settleChange(runs(), shop, place, "accept")).toContain("The change is now in");
      await delay(1500);
      expect(isChildRunning()).toBe(true);
    });
  });

  it("starts also when the file of programs is damaged or cannot be saved", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    writeFileSync(file(), "{");
    mkdirSync(`${file()}.whipster.tmp`);
    const { finished } = await startAgent();
    writeFileSync(gate(), "");
    expect((await finished).failure).toBeNull();
    expect(log).toHaveBeenCalled();
  });
});

const AT = Date.parse("2026-12-30T12:00:00Z");
const MAC_START = "Wed Dec 30 12:00:00 2026";
const NEXT_MAC_START = "Wed Dec 30 12:00:01 2026";
const fileTime = (ms: number) => String(BigInt(ms + 11_644_473_600_000) * 10_000n);

describe("ProgramFile", () => {
  const file = () => join(home, "programs.json");
  const saved = () => JSON.parse(readFileSync(file(), "utf8")).programs;
  const fail = () => {
    throw new Error("no answer");
  };
  const system = (extra: Partial<System>): System => ({
    platform: "linux",
    alive: () => true,
    readText: (path) => (path.endsWith("boot_id") ? "boot\n" : fail()),
    run: fail,
    runLater: () => Promise.reject(new Error("no answer")),
    bootedAt: () => 0,
    ...extra,
  });

  it.each([
    ["linux", true],
    ["darwin", true],
    ["win32", false],
  ] as const)("keeps on %s a program that ended while its group lives: %s", (platform, isKept) => {
    let isAlive = true;
    const own = system({ platform, alive: () => isAlive });
    const programs = new ProgramFile(file(), own);
    programs.add(50, "/runs/a");
    programs.end(50);
    expect(saved()).toHaveLength(isKept ? 1 : 0);
    expect(programs.isLeftIn("/runs/a")).toBe(isKept);
    const next = new ProgramFile(file(), own);
    expect(next.isLeftIn("/runs/a")).toBe(isKept);
    isAlive = false;
    expect(programs.isLeftIn("/runs/a")).toBe(false);
    expect(saved()).toEqual([]);
    expect(next.isLeftIn("/runs/a")).toBe(false);
  });

  it.each([
    ["darwin", MAC_START, NEXT_MAC_START],
    ["win32", fileTime(AT), fileTime(AT + 1)],
  ] as const)("learns the exact start on %s without waiting for it", async (platform, start, other) => {
    const answer = Promise.withResolvers<string>();
    const programs = new ProgramFile(file(), system({ platform, runLater: () => answer.promise }));
    programs.add(50, "/runs/a");
    expect(saved()).toMatchObject([{ pid: 50, birth: "" }]);
    answer.resolve(`${start}\r\n`);
    await vi.waitFor(() => expect(saved()).toMatchObject([{ pid: 50, birth: start }]));
    const isLeft = (now: string) => new ProgramFile(file(), system({ platform, run: () => `${now}\n` })).isLeftIn("/runs/a");
    expect(isLeft(start)).toBe(true);
    expect(isLeft(other)).toBe(false);
  });
});

describe("isSameProgram", () => {
  const program: Program = { pid: 50, place: "/runs/a", at: AT, birth: "boot:900" };
  const stat = (state: string, ticks: number) => `50 (node) ${state} ${"0 ".repeat(18)}${ticks} 0`;
  const system = (extra: Partial<System>): System => ({
    platform: "linux",
    alive: () => true,
    readText: (path) => (path.endsWith("boot_id") ? "boot\n" : stat("S", 900)),
    run: () => "",
    runLater: () => Promise.resolve(""),
    bootedAt: () => AT - 1000,
    ...extra,
  });
  const fail = () => {
    throw new Error("no answer");
  };
  const linux = (text: string) => ({ readText: (path: string) => (path.endsWith("boot_id") ? "boot\n" : text) });
  const withoutFirst = (boot: string) => ({ readText: (path: string) => (path.endsWith("boot_id") ? `${boot}\n` : fail()) });

  it.each([
    ["the same start on Linux", {}, true],
    ["another start on Linux", linux(stat("S", 901)), false],
    ["the same start on Linux after the clock jumped forward", { bootedAt: () => AT + 3_600_000 }, true],
    ["a group without its first process on Linux", withoutFirst("boot"), true],
    ["a group without its first process after another boot of Linux", withoutFirst("other"), false],
    ["a Linux that tells nothing", { readText: fail }, true],
    ["a group whose first process ended and was not collected", linux(stat("Z", 900)), true],
    ["nothing with this id", { alive: () => false }, false],
    ["a start before the computer booted on macOS", { platform: "darwin", run: fail, bootedAt: () => AT + 1 }, false],
    ["the same start on macOS", { platform: "darwin", run: () => `${MAC_START}\n` }, true],
    ["another start on macOS", { platform: "darwin", run: () => "Wed Dec 30 12:05:00 2026\n" }, false],
    ["a group without its first process on macOS", { platform: "darwin", run: fail }, true],
    ["the same start on Windows", { platform: "win32", run: () => `${fileTime(AT - 40)}\r\n` }, true],
    ["another start on Windows", { platform: "win32", run: () => `${fileTime(AT + 60_000)}\r\n` }, false],
    ["a process that just ended on Windows", { platform: "win32", run: () => "" }, false],
    ["no answer on Windows", { platform: "win32", run: fail }, true],
  ] satisfies [string, Partial<System>, boolean][])("tells for %s", (_name, extra, expected) => {
    const own = system(extra);
    expect(isSameProgram({ ...program, birth: own.platform === "linux" ? program.birth : "" }, own)).toBe(expected);
  });

  it.each([
    ["darwin", MAC_START, NEXT_MAC_START],
    ["win32", fileTime(AT), fileTime(AT + 1)],
  ] as const)("compares a known start exactly on %s, whatever the clock says", (platform, birth, other) => {
    const ask = (start: string) =>
      isSameProgram({ ...program, birth }, system({ platform, run: () => `${start}\n`, bootedAt: () => AT + 3_600_000 }));
    expect(ask(birth)).toBe(true);
    expect(ask(other)).toBe(false);
  });

  it.each([
    ["linux", -50],
    ["darwin", -50],
    ["win32", 50],
  ] as const)("asks on %s about %i", (platform, asked) => {
    const alive = vi.fn<System["alive"]>().mockReturnValue(false);
    isSameProgram(program, system({ platform, alive }));
    expect(alive).toHaveBeenCalledWith(asked);
  });
});

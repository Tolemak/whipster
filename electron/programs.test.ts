import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { JobResult } from "../src/core/runners.ts";
import { keepPrograms, leftNote, settleChange } from "./jobs.ts";
import { isSameProgram, ProgramFile, type Program, type System } from "./programs.ts";
import { fakeCodex, GIT_TIMEOUT, home, JOB, perform, setUpJobs, shop, start } from "./test-jobs.ts";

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

describe("isSameProgram", () => {
  const AT = Date.parse("2026-12-30T12:00:00");
  const program: Program = { pid: 50, place: "/runs/a", at: AT, birth: "boot:900" };
  const stat = (state: string, ticks: number) => `50 (node) ${state} ${"0 ".repeat(18)}${ticks} 0`;
  const system = (extra: Partial<System>): System => ({
    platform: "linux",
    alive: () => true,
    readText: (path) => (path.endsWith("boot_id") ? "boot\n" : stat("S", 900)),
    run: () => "",
    bootedAt: () => AT - 1000,
    ...extra,
  });
  const fail = () => {
    throw new Error("no answer");
  };
  const linux = (text: string) => ({ readText: (path: string) => (path.endsWith("boot_id") ? "boot\n" : text) });

  it.each([
    ["the same start on Linux", {}, true],
    ["another start on Linux", linux(stat("S", 901)), false],
    ["a group without its first process on Linux", { readText: fail }, true],
    ["a group whose first process ended and was not collected", linux(stat("Z", 900)), true],
    ["nothing with this id", { alive: () => false }, false],
    ["a start before the computer booted", { bootedAt: () => AT + 1 }, false],
    ["the same start on macOS", { platform: "darwin", run: () => "Wed Dec 30 12:00:00 2026\n" }, true],
    ["another start on macOS", { platform: "darwin", run: () => "Wed Dec 30 12:05:00 2026\n" }, false],
    ["a group without its first process on macOS", { platform: "darwin", run: fail }, true],
    ["the same start on Windows", { platform: "win32", run: () => `${AT - 40}\r\n` }, true],
    ["another start on Windows", { platform: "win32", run: () => `${AT + 60_000}\r\n` }, false],
    ["a process that just ended on Windows", { platform: "win32", run: () => "" }, false],
    ["no answer on Windows", { platform: "win32", run: fail }, true],
  ] satisfies [string, Partial<System>, boolean][])("tells for %s", (_name, extra, expected) => {
    expect(isSameProgram(program, system(extra))).toBe(expected);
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

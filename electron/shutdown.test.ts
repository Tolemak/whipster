import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseRouting } from "../src/core/flow.ts";
import { currentLimits } from "../src/core/limits.ts";
import { Router } from "../src/core/router.ts";
import type { Session } from "../src/core/types.ts";
import { clearCommitCopies, findCommit, keepPrograms, leftNote, readChange, settleChange } from "./jobs.ts";
import { ProgramFile } from "./programs.ts";
import { quitAfter } from "./shutdown.ts";
import { keeper, readJson } from "./store.ts";
import { fakeCodex, git, GIT_TIMEOUT, home, setUpJobs, shop, start } from "./test-jobs.ts";

describe("quitting", () => {
  const event = () => ({ preventDefault: vi.fn<() => void>() });

  it("waits for the work to stop, once, and then lets the app quit", async () => {
    const stopped = Promise.withResolvers<void>();
    const stop = vi.fn<() => Promise<void>>(() => stopped.promise);
    const quit = vi.fn<() => void>();
    const onQuit = quitAfter(stop, quit);
    const [first, second, last] = [event(), event(), event()];
    onQuit(first);
    onQuit(second);
    expect([first, second].map(({ preventDefault }) => preventDefault.mock.calls.length)).toEqual([1, 1]);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(quit).not.toHaveBeenCalled();
    stopped.resolve();
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1));
    onQuit(last);
    expect(last.preventDefault).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("quits also when stopping the work fails", async () => {
    const quit = vi.fn<() => void>();
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    quitAfter(() => Promise.reject(new Error("broken")), quit)(event());
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1));
  });
});

describe("a background task across a restart", GIT_TIMEOUT, () => {
  setUpJobs();

  const CHECK = "node -e \"process.exit(require('fs').readFileSync('cart.txt','utf8')==='half and rest'?0:1)\"";
  const file = () => join(home, "tasks.json");
  const runs = () => join(home, "runs");
  const lead = (): Session => ({
    id: "claude-desktop:1", source: "claude-desktop", cwd: shop, state: "working", tasks: [], whips: 0, armed: false, lastSeen: 1, transcript: "", quietMinutes: 0,
  });
  const routing = parseRouting({
    active: "f",
    flows: [{ id: "f", main: "claude-desktop", pools: [{ name: "code", providers: ["codex"], ask: false, background: true }] }],
  });

  function open(): Router {
    const save = keeper(file(), () => router.saved());
    const router: Router = new Router({
      routing: () => routing,
      limits: () => currentLimits({}, {}, Date.now()),
      sessions: () => [lead()],
      inScope: () => true,
      realPath: (path) => (existsSync(path) ? path : null),
      repoOf: () => null,
      confirm: () => Promise.resolve("allow"),
      isKnownCheck: () => true,
      rememberCheck: () => {},
      canLaunch: () => true,
      launch: (job, finish, onPlace) => start(job, { folder: runs(), runners: {}, timeoutMs: 60_000 }, finish, onPlace),
      readChange: (cwd, place, name) => readChange(runs(), cwd, place, name),
      findCommit,
      settle: (cwd, place, verdict, seal) => settleChange(runs(), cwd, place, verdict, seal),
      leftNote,
      onChange: save,
      waitMs: () => 60_000,
      now: Date.now,
      saved: readJson(file()),
    });
    return router;
  }

  it("goes on in the same worktree and reaches the lead that waited, under the same id", async () => {
    fakeCodex(`
      import { writeFileSync } from "node:fs";
      process.on("SIGTERM", () => {});
      writeFileSync("cart.txt", "half");
      setTimeout(() => writeFileSync("cart.txt", "written after the end"), 3000);
    `);
    const first = open();
    expect((await first.call(lead(), "send_task", { kind: "code", task: "Fix the cart", check: CHECK })).error).toBe(false);
    const place = () => first.snapshot()[0]?.place ?? "";
    await vi.waitFor(() => expect(readFileSync(join(place(), "cart.txt"), "utf8")).toBe("half"), 30_000);
    const waiting = first.call(lead(), "wait_for_result", { id: "1" });
    await first.shutdown(20_000);
    expect((await waiting).text).toContain("call wait_for_result with id 1 once Whipster runs");

    fakeCodex(`
      import { appendFileSync, readFileSync } from "node:fs";
      appendFileSync("cart.txt", " and rest");
      console.log(readFileSync(0, "utf8"));
    `);
    const second = open();
    second.resume();
    const { text } = await second.call(lead(), "wait_for_result", { id: "1" });
    expect(text).toContain("codex finished task 1");
    expect(text).toContain("The work in this folder is unfinished.");
    expect(second.snapshot()).toMatchObject([{ id: "1", place: place(), decision: "wait", failure: null }]);
    expect((await second.call(lead(), "decide_change", { id: "1", verdict: "accept" })).error).toBe(false);
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("half and rest");
    expect(git("worktree", "list", "--porcelain").match(/^worktree /gmu)).toHaveLength(1);
    expect(readdirSync(runs())).toEqual([]);
  });

  it("prepares a new worktree when it was closed while the first one was being prepared", async () => {
    const [log, gate, script] = [join(home, "prepare.log"), join(home, "gate"), join(home, "prepare.cjs")];
    writeFileSync(script, `
      const fs = require("fs");
      fs.appendFileSync(${JSON.stringify(log)}, "+");
      if (!fs.existsSync(${JSON.stringify(gate)})) setInterval(() => {}, 1000);
    `);
    fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "half and rest");console.log("done");');
    const first = open();
    await first.call(lead(), "send_task", { kind: "code", task: "Fix the cart", check: CHECK, prepare: `node "${script}"` });
    await vi.waitFor(() => expect(readFileSync(log, "utf8")).toBe("+"), 30_000);
    await first.shutdown(20_000);
    expect(git("worktree", "list", "--porcelain").match(/^worktree /gmu)).toHaveLength(1);
    writeFileSync(gate, "");
    const second = open();
    second.resume();
    expect((await second.call(lead(), "wait_for_result", { id: "1" })).text).toContain("codex finished task 1");
    expect(readFileSync(log, "utf8")).toBe("++");
    expect(second.snapshot()).toMatchObject([{ id: "1", decision: "wait", failure: null }]);
  });

  it("ends the task when its worktree was deleted in between", async () => {
    fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "half");setTimeout(() => {}, 60000);');
    const first = open();
    await first.call(lead(), "send_task", { kind: "code", task: "Fix the cart", check: CHECK });
    const place = () => first.snapshot()[0]?.place ?? "";
    await vi.waitFor(() => expect(readFileSync(join(place(), "cart.txt"), "utf8")).toBe("half"), 30_000);
    await first.shutdown(20_000);
    git("worktree", "remove", "--force", place());
    writeFileSync(join(shop, "cart.txt"), "old");
    const second = open();
    second.resume();
    expect((await second.call(lead(), "wait_for_result", { id: "1" })).text).toContain(`${place()} is gone`);
  });

  it("offers no half-prepared worktree after a crash, and names it while the command still runs there", async () => {
    const [ready, gate, script, programs] = ["ready", "gate", "prepare.cjs", "programs.json"].map((name) => join(home, name)) as [string, string, string, string];
    writeFileSync(script, `
      const fs = require("fs");
      fs.writeFileSync(${JSON.stringify(ready)}, process.cwd());
      setInterval(() => fs.existsSync(${JSON.stringify(gate)}) && process.exit(1), 50);
    `);
    fakeCodex("");
    keepPrograms(new ProgramFile(programs));
    const first = open();
    await first.call(lead(), "send_task", { kind: "code", task: "Fix the cart", check: CHECK, prepare: `node "${script}"` });
    await vi.waitFor(() => expect(readFileSync(ready, "utf8")).not.toBe(""), 30_000);
    keepPrograms(new ProgramFile(programs));
    const second = open();
    const copy = join(runs(), readdirSync(runs()).find((name) => /^whipster-[0-9a-f]{8}$/u.test(name)) ?? "");
    expect(second.snapshot()).toMatchObject([{ state: "failed", failure: "restart", decision: null, place: "" }]);
    const { text } = await second.call(lead(), "wait_for_result", { id: "1" });
    expect(text).toContain("a program may still run and change the files");
    expect(text).toContain(`It stays in ${copy}`);
    await clearCommitCopies(runs());
    expect(existsSync(join(copy, "cart.txt"))).toBe(true);
    writeFileSync(gate, "");
    await vi.waitFor(() => expect(first.snapshot()).toMatchObject([{ failure: "setup", place: "" }]), 30_000);
    expect(readdirSync(runs())).toEqual([]);
  });
});

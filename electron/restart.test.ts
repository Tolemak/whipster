import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { closeSync, mkdirSync, openSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { expect, it, vi, type Mock } from "vitest";
import { parseRouting } from "../src/core/flow.ts";
import type { Readings } from "../src/core/limits.ts";
import type { Router } from "../src/core/router.ts";
import { parseSettings } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import type { AppState } from "../src/core/types.ts";
import { MESSAGES } from "../src/i18n.ts";
import { limitNotices, notices } from "./notices.ts";
import { createBridgeServer, settleLimits } from "./server.ts";
import { makeHome, removeHome } from "./test-home.ts";
import { SessionWindows, type Run } from "./windows.ts";

const processes = "10 5 node.exe\n5 3 @123 claude.exe\n3 1 Claude.exe";
const reused = processes.replace("@123", "@456");
const moved = `${processes}\n11 5 node.exe\n20 7 node.exe\n7 3 @456 claude.exe`;
const id = "claude-other:old";

function restart(home: string, run: Run = () => Promise.resolve(processes), now = Date.now) {
  const bindings = join(home, "sessions.json");
  const windows = new SessionWindows("win32", run, () => true);
  const supervisor = new Supervisor({
    settings: () => parseSettings({ folders: [home] }),
    onChange: () => {}, onCount: () => {}, now, waitMs: 5000,
  });
  const drop = vi.fn<Router["drop"]>();
  const call = vi.fn<Router["call"]>().mockResolvedValue({ text: "", error: false });
  const router = { drop, limitHit: vi.fn<Router["limitHit"]>(), renew: vi.fn<Router["renew"]>(), call } as unknown as Router;
  const server = createBridgeServer({ bindings, supervisor, windows, router, token: "test", bridgeHash: "", onTurnEnd: () => {} });
  function post(session: string, disconnect = false, extra: object = {}) {
    const body = session ? { hook_event_name: "UserPromptSubmit", session_id: session } : { tool: "list_agents" };
    const request = Object.assign(Readable.from([Buffer.from(JSON.stringify({ ...body, pid: 10, cwd: home, ...extra }))]), {
      headers: { authorization: "Bearer test" }, method: "POST", url: session ? "/hook/claude" : "/router/claude",
    });
    return new Promise<number>((resolve) => {
      const response = Object.assign(new EventEmitter(), { writeHead: (status: number) => ({ end: () => resolve(status) }) });
      server.emit("request", request, response);
      if (disconnect) {
        response.emit("close");
        setImmediate(() => request.destroy());
      }
    });
  }
  return { post, windows, supervisor, drop, call, bindings };
}

async function savedHome(last = "old") {
  const home = makeHome("restart");
  const first = restart(home);
  expect(await first.post("old")).toBe(200);
  expect(await first.post(last)).toBe(200);
  const saved = readFileSync(first.bindings, "utf8");
  expect(saved).toContain(id);
  expect(saved).toContain(`claude-other:${last}`);
  return home;
}

function pauseNext(run: Mock<Run>, output: string) {
  const { promise, resolve } = Promise.withResolvers<string>();
  const calls = run.mock.calls.length;
  run.mockImplementationOnce(() => promise);
  return { started: () => vi.waitFor(() => expect(run).toHaveBeenCalledTimes(calls + 1)), release: () => resolve(output) };
}

it("skips stale bindings after a missed SessionEnd", async ({ onTestFinished }) => {
  const home = await savedHome();
  onTestFinished(() => removeHome(home));
  writeFileSync(join(home, "bridge.json"), "{");
  const input = join(home, "input");
  writeFileSync(input, JSON.stringify({ hook_event_name: "SessionEnd", session_id: "old" }));
  const fd = openSync(input, "r");
  try {
    execFileSync(process.execPath, ["bridge/whipster-hook.mjs", "claude"], {
      env: { ...process.env, WHIPSTER_HOME: home, CLAUDE_PID: "5", WHIPSTER_RUN: "", GROK_SESSION_ID: "" },
      stdio: [fd, "ignore", "inherit"],
    });
  } finally {
    closeSync(fd);
  }
  const next = restart(home);
  expect(await next.post("")).toBe(200);
  expect(next.windows.isTracked(id)).toBe(false);
  expect(next.supervisor.opening(id)).toBeUndefined();
});

it("rejects a miss during process verification", async ({ onTestFinished }) => {
  const home = await savedHome();
  onTestFinished(() => removeHome(home));
  const next = restart(home, () => {
    writeFileSync(join(home, "sessions.missed"), "5");
    return Promise.resolve(processes);
  });
  expect(await next.post("")).toBe(200);
  expect(next.windows.isTracked(id)).toBe(false);
  expect(next.supervisor.opening(id)).toBeUndefined();
});

it("applies a disconnected hook after slow restoration", async ({ onTestFinished }) => {
  const home = await savedHome();
  onTestFinished(() => removeHome(home));
  const run = vi.fn<Run>().mockResolvedValue(processes);
  run.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(processes), 50)));
  const next = restart(home, run);
  expect(await next.post("new", true)).toBe(200);
  expect(next.windows.isTracked("claude-other:new")).toBe(true);
});

it.each([false, true])("keeps a restored session only after its own hook: %s", async (confirmed) => {
  const home = await savedHome();
  try {
    const next = restart(home);
    expect(await next.post("")).toBe(200);
    expect(next.windows.isTracked(id)).toBe(true);
    if (confirmed) {
      await next.post("old");
    }
    expect(await next.post("new")).toBe(200);
    expect(readFileSync(next.bindings, "utf8").includes(id)).toBe(confirmed);
    expect(next.windows.isTracked(id)).toBe(confirmed);
    expect(next.supervisor.opening(id) != null).toBe(confirmed);
    expect(next.drop).not.toHaveBeenCalled();
  } finally {
    await removeHome(home);
  }
});

it("drops a restored session once its process id belongs to another agent", async ({ onTestFinished }) => {
  const home = await savedHome();
  onTestFinished(() => removeHome(home));
  const run = vi.fn<Run>().mockResolvedValue(processes);
  const next = restart(home, run);
  await next.post("");
  expect(next.call).toHaveBeenCalledTimes(1);
  run.mockResolvedValue(reused);
  await next.post("");
  expect(next.call).toHaveBeenCalledTimes(1);
  expect(next.drop).toHaveBeenCalledWith(id);
  expect(next.supervisor.snapshot().sessions).toEqual([]);
});

it.each([
  ["is dropped for a new one", "new", {}],
  ["moves to another process", "old", { hook_event_name: "SessionStart", pid: 20 }],
])("refuses a request when its session %s during the match", async (_name, session, extra) => {
  const home = await savedHome();
  try {
    const run = vi.fn<Run>().mockResolvedValue(moved);
    const next = restart(home, run);
    await next.post("");
    expect(next.call).toHaveBeenCalledTimes(1);
    const match = pauseNext(run, moved);
    const request = next.post("", false, { pid: 11 });
    await match.started();
    await next.post(session, false, extra);
    match.release();
    expect(await request).toBe(200);
    expect(next.call).toHaveBeenCalledTimes(1);
  } finally {
    await removeHome(home);
  }
});

it("does not guess another session when the caller becomes known during the match", async ({ onTestFinished }) => {
  const home = makeHome("restart");
  onTestFinished(() => removeHome(home));
  const run = vi.fn<Run>().mockResolvedValue(processes);
  const next = restart(home, run);
  await next.post("untracked", false, { pid: 99 });
  const match = pauseNext(run, processes);
  const request = next.post("");
  await match.started();
  await next.post("new");
  match.release();
  await request;
  expect(next.call).not.toHaveBeenCalled();
  await next.post("");
  expect(next.call.mock.calls[0]?.[0].id).toBe("claude-other:new");
});

it.each([
  ["another process starts it", moved, { hook_event_name: "SessionStart", pid: 20 }, true],
  ["another process continues it", moved, { pid: 20 }, true],
  ["its process id was reused", reused, { hook_event_name: "SessionStart" }, true],
  ["the same process starts it again", processes, { hook_event_name: "SessionStart" }, false],
])("takes the folder of a restored session from the process that runs it: %s", async (_name, list, extra, isNew) => {
  const home = await savedHome();
  try {
    const run = vi.fn<Run>().mockResolvedValue(processes);
    const next = restart(home, run);
    await next.post("");
    run.mockResolvedValue(list);
    const other = join(home, "other");
    await next.post("old", false, { ...extra, cwd: other });
    expect(next.supervisor.opening(id)?.folder).toBe(isNew ? other : home);
  } finally {
    await removeHome(home);
  }
});

it("keeps no old folder when the new process reports none", async ({ onTestFinished }) => {
  const home = await savedHome();
  onTestFinished(() => removeHome(home));
  const next = restart(home, () => Promise.resolve(moved));
  await next.post("");
  await next.post("old", false, { hook_event_name: "SessionStart", pid: 20, cwd: "" });
  expect(next.supervisor.opening(id)).toBeUndefined();
  expect(next.supervisor.snapshot().sessions.map(({ cwd }) => cwd)).toEqual([""]);
});

it.each([
  ["keeps", "each prompt of the first", "old", "old", {}, ["old", "second"]],
  ["keeps", "the end of the first", "old", "", { hook_event_name: "SessionEnd" }, ["second"]],
  ["drops", "a prompt of a new one", "new", "", {}, ["new"]],
  ["drops", "a new one whose process is unknown", "new", "", { pid: 99 }, ["new"]],
])("%s the other restored sessions of a process after %s", async (_verb, _name, session, then, extra, left) => {
  const home = await savedHome("second");
  try {
    const next = restart(home);
    await next.post("");
    await next.post(session, false, extra);
    await next.post(then);
    const ids = next.supervisor.snapshot().sessions.map((item) => item.id);
    expect(ids.toSorted()).toEqual(left.map((name) => `claude-other:${name}`));
  } finally {
    await removeHome(home);
  }
});

it("tells once after a restart that a limit is back", async ({ onTestFinished }) => {
  const home = makeHome("restart");
  onTestFinished(() => removeHome(home));
  const at = Date.now() + 60_000;
  const readings: Readings = { claude: { remaining: 0, at, windows: [{ label: "session", remaining: 0, resetsAt: at + 1000 }] } };
  const first = restart(home);
  await first.post("old", false, { hook_event_name: "StopFailure", error: "rate_limit" });
  expect(settleLimits(first, readings)).toEqual([]);

  const early = restart(home);
  await early.post("");
  expect(early.supervisor.snapshot().sessions).toMatchObject([{ id, state: "waiting", failure: "limit", limit: { until: at + 1000, isBack: false } }]);
  const next = notices();
  const empty = { sessions: [], approvals: [], tasks: [], routing: parseRouting({}) } as unknown as AppState;
  next(empty, "en");
  expect(next({ ...empty, ...early.supervisor.snapshot() }, "en")).toEqual([]);

  const later = () => at + 1000;
  const second = restart(home, undefined, later);
  await second.post("");
  const back = settleLimits(second, {});
  expect(limitNotices(back, "en")).toMatchObject([{ title: "Whipster · claude-other", body: MESSAGES.en.alerts.limitBack }]);
  expect(settleLimits(second, {})).toEqual([]);

  const third = restart(home, undefined, later);
  await third.post("");
  expect(settleLimits(third, {})).toEqual([]);
  expect(third.supervisor.snapshot().sessions[0]?.limit?.isBack).toBe(true);
});

async function limitedHome(resetsAt: number) {
  const home = makeHome("restart");
  let now = Date.now();
  const app = restart(home, undefined, () => now);
  const blocker = `${app.bindings}.whipster.tmp`;
  await app.post("old", false, { hook_event_name: "StopFailure", error: "rate_limit" });
  const reading = (at: number, reset = resetsAt): Readings => ({
    claude: { remaining: 0, at, windows: [{ label: "session", remaining: 0, resetsAt: reset }] },
  });
  expect(settleLimits(app, reading(now))).toEqual([]);
  return {
    home,
    app,
    reading,
    setNow: (value: number) => {
      now = value;
    },
    breakDisk: () => mkdirSync(blocker),
    fixDisk: () => rmdirSync(blocker),
  };
}

async function reopened(home: string, now: number) {
  const next = restart(home, undefined, () => now);
  await next.post("");
  return next;
}

it("tells that a limit is back only once the state is stored", async ({ onTestFinished }) => {
  const reset = Date.now() + 60_000;
  const { home, app, setNow, breakDisk, fixDisk } = await limitedHome(reset);
  onTestFinished(() => removeHome(home));
  setNow(reset);
  breakDisk();
  expect(settleLimits(app, {})).toEqual([]);
  expect(settleLimits(app, {})).toEqual([]);
  expect(app.supervisor.snapshot().sessions[0]?.limit?.isBack).toBe(true);
  fixDisk();
  expect(settleLimits(app, {}).map((session) => session.id)).toEqual([id]);
  expect(settleLimits(app, {})).toEqual([]);
  expect(settleLimits(await reopened(home, reset), {})).toEqual([]);
});

it.each([
  ["nothing", [], false],
  ["the hook of another session", ["second"], true],
])("tells once after a restart that came before the retry, when %s was stored in between", async (_name, hooks, isStored) => {
  const reset = Date.now() + 60_000;
  const { home, app, setNow, breakDisk, fixDisk } = await limitedHome(reset);
  try {
    setNow(reset);
    breakDisk();
    expect(settleLimits(app, {})).toEqual([]);
    fixDisk();
    await Promise.all(hooks.map((session) => app.post(session)));
    expect(readFileSync(app.bindings, "utf8").includes('"isBack": true')).toBe(isStored);
    const next = await reopened(home, reset);
    expect(settleLimits(next, {}).map((session) => session.id)).toEqual([id]);
    expect(settleLimits(next, {})).toEqual([]);
  } finally {
    await removeHome(home);
  }
});

it("stores a moved reset time after a failed write", async ({ onTestFinished }) => {
  const reset = Date.now() + 60_000;
  const { home, app, reading, setNow, breakDisk, fixDisk } = await limitedHome(reset);
  onTestFinished(() => removeHome(home));
  setNow(reset + 1);
  breakDisk();
  const moved = reading(reset + 1, reset + 60_000);
  expect(settleLimits(app, moved)).toEqual([]);
  fixDisk();
  expect(settleLimits(app, moved)).toEqual([]);
  const next = await reopened(home, reset + 2);
  expect(settleLimits(next, {})).toEqual([]);
  expect(next.supervisor.snapshot().sessions[0]?.limit?.until).toBe(reset + 60_000);
});

it("forgets an untold notice when the user resumes, also if that write fails", async ({ onTestFinished }) => {
  const reset = Date.now() + 60_000;
  const { home, app, setNow, breakDisk, fixDisk } = await limitedHome(reset);
  onTestFinished(() => removeHome(home));
  setNow(reset);
  breakDisk();
  expect(settleLimits(app, {})).toEqual([]);
  await app.post("old");
  fixDisk();
  expect(settleLimits(app, {})).toEqual([]);
  expect(settleLimits(await reopened(home, reset), {})).toEqual([]);
});

it.each([
  ["the last release", undefined, "idle", 0],
  ["the previous version before the reset", { isBack: false }, "waiting", 1],
  ["the previous version after its notice", { isBack: true }, "waiting", 0],
])("reads sessions saved by %s", async (_name, limit, state, told) => {
  const home = await savedHome();
  try {
    const file = join(home, "sessions.json");
    const { version, sessions } = JSON.parse(readFileSync(file, "utf8")) as { version: number; sessions: object[] };
    const until = Date.now() + 1000;
    const wait = limit && { since: 1, until, isRead: true, ...limit };
    writeFileSync(file, JSON.stringify({ version, sessions: sessions.map((session) => Object.assign(session, { limit: wait })) }));
    const next = await reopened(home, until);
    expect(next.supervisor.snapshot().sessions).toMatchObject([{ id, state }]);
    expect(settleLimits(next, {})).toHaveLength(told);
    expect(settleLimits(next, {})).toEqual([]);
  } finally {
    await removeHome(home);
  }
});

it("restores the parent window on Windows", async () => {
  const run = vi.fn<Run>().mockResolvedValue(processes);
  const windows = new SessionWindows("win32", run, () => true);
  await windows.restore([{ id, pid: 5, birth: "123" }]);
  await windows.show(id);
  expect(run.mock.calls[1]?.[1].at(-1)).toContain("$ids = 5,3\n");
});

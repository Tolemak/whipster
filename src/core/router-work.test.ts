import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isExpiring, isUsable, parseRouting, type Routing } from "./flow.ts";
import { median, parseHistory, scores, trustIn, type Answer, type RunRecord } from "./history.ts";
import { asObject } from "./json.ts";
import { OVERRIDE_LIMIT, parseTasks, shorten, TEXT_LIMIT, trimmed, type RouterTask } from "./ledger.ts";
import { currentLimits, READING_FOR_MS, typedReading, type Reading } from "./limits.ts";
import { Router, type Request, type RouterOptions } from "./router.ts";
import { briefOf, judgeBrief, StaleChange, verdictIn, type JobResult, type Runners } from "./runners.ts";
import { checkLine, isAllowedCommand, isKnownCheck, parseSettings } from "./settings.ts";
import type { Session } from "./types.ts";

const FOLDER = "C:/work/shop";
const SHA = "1a2b3c4d".repeat(5);
const ADOPTION_MS = 10 * 60_000;
const lead: Session = {
  id: "claude-desktop:1", source: "claude-desktop", cwd: FOLDER, state: "working", tasks: [], whips: 0, armed: false, lastSeen: 1, transcript: "", quietMinutes: 0,
};
const worker: Session = { ...lead, id: "codex:1", source: "codex" };
const flow = (extra: object = {}): Routing =>
  parseRouting({
    active: "f",
    flows: [{ id: "f", main: "claude-desktop", pools: [{ name: "code", providers: ["codex", "grok"], ask: false, background: true, ...extra }] }],
  });
const result = (extra: Partial<JobResult> = {}): JobResult => ({ failure: null, stopReason: null, report: "done", tokens: null, place: "", ...extra });
const confirm = vi.fn<(session: Session, request: Request) => Promise<Answer | "nobody">>();
const launch = vi.fn<RouterOptions["launch"]>();
const readChange = vi.fn<RouterOptions["readChange"]>();
const forgetChange = vi.fn<(place: string) => void>();
const settle = vi.fn<RouterOptions["settle"]>();
const realPath = vi.fn<RouterOptions["realPath"]>();
const rememberCheck = vi.fn<RouterOptions["rememberCheck"]>();
const findCommit = vi.fn<RouterOptions["findCommit"]>();
let routing: Routing;
let limits: Record<string, number | Reading>;
let manual: Record<string, Reading>;
let sessions: Session[];
let now: number;
let router: Router;
let turbo: boolean;
let askCommands: boolean;
let opencode: boolean;
let refreshLimits: RouterOptions["refreshLimits"];
let onLimitsRead: () => void;
let roles: Map<string, () => string>;
const OWN = { read: ["own"], run: [], edit: ["own"], report: [] };
let runners: Runners;

const open = (saved?: unknown, onChange: RouterOptions["onChange"] = () => {}, extra: Partial<RouterOptions> = {}) =>
  new Router({
    ...extra,
    routing: () => routing,
    turbo: () => turbo,
    limits: () => {
      const found = currentLimits(Object.fromEntries(Object.entries(limits).map(([client, left]) => [client, typeof left === "number" ? typedReading(left, now) : left])), manual, now);
      onLimitsRead();
      return found;
    },
    sessions: () => sessions,
    repoOf: () => null,
    findCommit,
    inScope: () => true,
    realPath,
    confirm,
    isKnownCheck: (folder, check) => isAllowedCommand(parseSettings({ askCommands, checks: [checkLine(FOLDER, "npm run known")] }), folder, check),
    rememberCheck,
    canLaunch: (client) => client !== "opencode" || opencode,
    launch,
    readChange,
    forgetChange,
    settle,
    onChange,
    waitMs: () => 20,
    now: () => now,
    saved,
    ...(refreshLimits === undefined ? {} : { refreshLimits }),
    roles: () => roles,
    hash: (text) => String(Array.from(text).reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 1_000_003, 7)),
    runners: () => runners,
  });
const send = (extra: object = {}) => router.call(lead, "send_task", { kind: "code", task: "Fix the cart", ...extra });
const read = async (id = "1") => (await router.call(lead, "wait_for_result", { id })).text;
const decide = (verdict: string, notes = "", id = "1") => router.call(lead, "decide_change", { id, verdict, notes });
const end = (call: number, extra: Partial<JobResult> = {}) => launch.mock.calls[call]?.[1](result(extra));
const leave = (beforeDeadline: () => void = () => {}) => {
  vi.useFakeTimers();
  try {
    sessions = sessions.filter(({ id }) => id !== lead.id);
    router.drop(lead.id);
    beforeDeadline();
    vi.advanceTimersByTime(ADOPTION_MS);
  } finally {
    vi.useRealTimers();
  }
};
const clients = () => launch.mock.calls.map(([job]) => job.client);

beforeEach(() => {
  now = 1_000_000;
  turbo = false;
  askCommands = true;
  opencode = false;
  refreshLimits = undefined;
  onLimitsRead = () => {};
  roles = new Map();
  runners = { codex: OWN, grok: OWN };
  routing = flow();
  limits = {};
  manual = {};
  sessions = [lead];
  confirm.mockReset().mockResolvedValue("allow");
  launch.mockReset().mockReturnValue(() => {});
  readChange.mockReset().mockResolvedValue({ seal: "tree-1", text: "M cart.txt | +1 -1\n" });
  forgetChange.mockReset();
  settle.mockReset().mockResolvedValue("The change is now in the project.");
  realPath.mockReset().mockImplementation((path) => path);
  rememberCheck.mockReset();
  findCommit.mockReset().mockResolvedValue(SHA);
  router = open();
});

describe("a task at a commit", () => {
  it("reads the full SHA and shows it in the approval, the task and the report", async () => {
    routing = flow({ ask: true });
    expect((await send({ commit: "1A2B3C4", folder: `${FOLDER}/api` })).text).toContain("started in the background");
    expect(findCommit).toHaveBeenCalledWith(`${FOLDER}/api`, "1A2B3C4");
    expect(confirm.mock.calls[0]?.[1]).toMatchObject({ detail: expect.stringContaining(`commit: ${SHA}`) });
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ commit: SHA, check: "", output: "" });
    expect(briefOf(launch.mock.calls[0]![0])).toContain(`at commit ${SHA}`);
    launch.mock.calls[0]?.[2]("C:/runs/a");
    router.cancel("1");
    const text = await read();
    expect(text).toContain(`The task was to read commit ${SHA}.\nThe user stopped this task.`);
    expect(text).not.toContain("separate worktree");
  });

  it.each(["main", "HEAD", "--all", "-f", "1a2", "1a2b3c4^", "1a2b3c4 --force", " ", 1_234_567, null, ["1a2b3c4"]])("refuses %j without looking it up", async (commit) => {
    expect(await send({ commit })).toEqual({ error: true, text: expect.stringContaining("Give commit as a full or short hex SHA") });
    expect(findCommit).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it("refuses an unknown commit before it asks or starts anyone", async () => {
    routing = flow({ ask: true });
    findCommit.mockRejectedValue(new Error("commit: there is no commit 1a2b3c4"));
    expect(await send({ commit: "1a2b3c4" })).toEqual({ error: true, text: "The task was not sent. commit: there is no commit 1a2b3c4" });
    expect(confirm).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
    expect(router.snapshot()).toEqual([]);
  });

  it("is not for a task with a check or output", async () => {
    const answers = await Promise.all([{ check: "npm test" }, { output: "var/out" }].map((extra) => send({ ...extra, commit: "1a2b3c4" })));
    answers.forEach((answer) => expect(answer).toEqual({ error: true, text: expect.stringContaining("without check or output") }));
    expect(launch).not.toHaveBeenCalled();
  });

  it("does not go to an open session and says so", async () => {
    routing = flow({ background: false });
    sessions = [lead, worker];
    expect(await send({ commit: "1a2b3c4" })).toEqual({ error: true, text: expect.stringContaining("No background agent can take this") });
    expect(router.snapshot()).toEqual([]);
  });

  it("is not sent when its sender was closed while the commit was looked up", async () => {
    findCommit.mockImplementation(async () => {
      sessions = [];
      return SHA;
    });
    expect(await send({ commit: "1a2b3c4" })).toEqual({ error: true, text: expect.stringContaining("was closed in the meantime") });
    expect(launch).not.toHaveBeenCalled();
  });

  it("keeps the SHA in the queue, over a restart and when another agent takes over", async () => {
    const reading: Reading = { at: now, remaining: 0, windows: [{ label: "session", remaining: 0, resetsAt: now + 60_000 }] };
    limits = { codex: reading, grok: reading };
    await send({ commit: "1a2b3c4" });
    expect(router.snapshot()[0]).toMatchObject({ state: "queued", commit: SHA });
    expect(launch).not.toHaveBeenCalled();
    router.stopAll();
    router = open(JSON.parse(JSON.stringify(router.saved())));
    findCommit.mockRejectedValue(new Error("not asked again"));
    now += 60_000;
    limits = {};
    router.resume();
    end(0, { failure: "agent" });
    expect(clients()).toEqual(["codex", "grok"]);
    expect(launch.mock.calls.map(([job]) => job.commit)).toEqual([SHA, SHA]);
  });

  it("names no worktree after a restart in the middle, because Whipster removes it", async () => {
    await send({ commit: "1a2b3c4" });
    launch.mock.calls[0]?.[2]("C:/runs/a");
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(router.snapshot()[0]).toMatchObject({ failure: "restart", place: "", commit: SHA, decision: null });
    expect(await read()).toContain(`The task was to read commit ${SHA}.`);
  });

  it("starts from the project, not from the folder of the agent that passes it on", async () => {
    routing = flow({ delegate: true });
    await send({ to: "codex", delegate: true });
    const manager = { ...worker, id: "background:1", workdir: "C:/runs/manager" };
    const sent = await router.call(manager, "send_task", { kind: "code", task: "Review", commit: "1a2b3c4" });
    expect(sent.error).toBe(false);
    expect(launch.mock.calls[1]?.[0]).toMatchObject({ cwd: FOLDER, commit: SHA });
  });
});

describe("a check that does not pass", () => {
  const checkFailure = { step: "python -m unittest", code: 1, signal: null, timedOut: false, output: "FAILED (errors=1)" };

  it("tells the lead the step, the exit code and the end of the output, keeps them with the task and drops them for the next round", async () => {
    await send({ check: "npm test" });
    end(0, { failure: "check", report: "done", place: "C:/runs/a", checkFailure });
    expect(await read()).toContain("Failed step: python -m unittest\nResult: exit code 1\nEnd of the output:\nFAILED (errors=1)");
    expect(parseTasks(asObject(JSON.parse(JSON.stringify(router.saved()))).tasks)[0]?.checkFailure).toEqual(checkFailure);
    await decide("redo", "Fix the test");
    expect(router.snapshot()[0]?.checkFailure).toBeUndefined();
  });

  it.each([
    [{ timedOut: true }, "Result: ran out of time"],
    [{ code: null, signal: "SIGKILL" }, "Result: ended by signal SIGKILL"],
    [{ code: null }, "Result: did not start"],
    [{ byCommand: true, step: "", code: 2 }, "did not report which step of the check failed. The command itself: exit code 2"],
  ])("words the result %j", async (extra, words) => {
    await send({ check: "npm test" });
    end(0, { failure: "check", place: "C:/runs/a", checkFailure: { ...checkFailure, ...extra } });
    expect(await read()).toContain(words);
  });
});

describe("a command refused in a background run", () => {
  it("is told apart from a refusal by the user", async () => {
    await send();
    end(0, { failure: "agent", stopReason: "permission" });
    end(1, { failure: "agent", stopReason: "permission" });
    expect(await read()).toContain("Stop reason: permission. A command needed an approval, and a background run has no window where anyone could give it. The user was not asked.");
  });
});

describe("the default route", () => {
  const pools = (...extra: object[]): Routing =>
    parseRouting({ active: "f", flows: [{ id: "f", main: "claude-desktop", pools: [{ name: "code", providers: ["codex"], ask: true, background: true }, ...extra] }] });

  it("takes work without a kind, or of a kind no pool has, from every background agent and without asking", async () => {
    routing = pools({ name: "review", providers: ["grok"], background: true }, { name: "chat", providers: ["opencode"] });
    limits = { codex: 90, grok: 40 };
    await send({ kind: "" });
    await send({ kind: "translations" });
    expect(confirm).not.toHaveBeenCalled();
    expect(clients()).toEqual(["codex", "grok"]);
    expect(parseTasks(asObject(router.saved()).tasks).map(({ kind, pool }) => [kind, pool])).toEqual([["any", "any"], ["any", "any"]]);
    expect((await router.call(lead, "list_agents", {})).text).toMatch(/- any \(default route: .+\): codex .+; grok /u);
    end(0, { failure: "agent" });
    end(1);
    expect(clients()).toEqual(["codex", "grok", "grok"]);
  });

  it("is the user's own pool of that name when there is one, and missing without background pools", async () => {
    routing = pools({ name: "Any", providers: ["grok"], ask: true, background: true });
    await send({ kind: "" });
    expect([confirm.mock.calls.length, clients()]).toEqual([1, ["grok"]]);
    routing = parseRouting({ active: "f", flows: [{ id: "f", main: "claude-desktop", pools: [{ name: "code", providers: ["codex"] }] }] });
    expect((await send({ kind: "" })).text).toContain("no default route");
  });
});

describe("smart choice", () => {
  it("starts with whoever has most of the limit left, whatever the order", async () => {
    limits = { codex: 28, grok: 99 };
    await send();
    expect(clients()).toEqual(["grok"]);
    expect((await router.call(lead, "list_agents", {})).text).toMatch(/code: grok.+; codex/u);
  });

  it("trusts an agent less after its own failures in this pool", async () => {
    limits = { codex: 60, grok: 80 };
    const run: RunRecord = { at: now, source: "grok", pool: "code", failure: "check", moved: false, ms: 1, tokens: null };
    router = open({ history: { runs: [run, run] } });
    await send();
    expect(clients()).toEqual(["codex"]);
    const trust = (extra: Partial<RunRecord>) => trustIn({ runs: [{ ...run, ...extra }], decisions: [], answers: [], kept: [] }, "code", "grok");
    expect([trust({ failure: null }), trust({ failure: "limit" }), trust({ failure: "check-not-run" }), trust({ pool: "docs" })]).toEqual([1, 1, 1, 1]);
    expect(trust({ failure: "agent" })).toBeCloseTo(2 / 3);
  });
});

describe("a reading that is no longer refreshed", () => {
  const week = (remaining: number): Reading => ({ remaining, at: now, windows: [{ label: "week", remaining, resetsAt: now + 86_400_000 }] });
  const listed = async () => (await router.call(lead, "list_agents", {})).text;

  it("is listed with its age, apart from a typed limit", async () => {
    limits = { codex: week(80) };
    manual = { grok: typedReading(40, now) };
    now += 7 * 60_000;
    expect(await listed()).toContain("codex (80% of the limit left, read 7 min ago, starts in the background)");
    expect(await listed()).toContain("grok (40% of the limit left, typed 7 min ago, starts in the background)");
  });

  it("decides nothing once it is too old", async () => {
    routing = flow({ pick: "order" });
    limits = { codex: week(0) };
    now += READING_FOR_MS - 1;
    await send();
    expect(clients()).toEqual(["grok"]);
    now += 1;
    expect(await listed()).toContain("codex (limit unknown, starts in the background)");
    await send();
    expect(clients()).toEqual(["grok", "codex"]);
  });
});

describe("the long limit window", () => {
  const HOUR = 3_600_000;
  const long = (remaining: number, resetsIn: number | null = null, session = 100, label = "week"): Reading => ({
    remaining: Math.min(remaining, session),
    at: now,
    windows: [
      { label: "session", remaining: session, resetsAt: null },
      { label, remaining, resetsAt: resetsIn === null ? null : now + resetsIn * HOUR },
    ],
  });
  const listed = async () => (await router.call(lead, "list_agents", {})).text.split("\n").find((line) => line.startsWith("- code")) ?? "";
  const order = async () => Array.from((await listed()).matchAll(/(codex|grok|claude-cli) \(/gu), ([, source]) => source);
  const sendMany = (count: number) => Promise.all(Array.from({ length: count }, () => send()));
  const states = () => router.snapshot().map(({ state }) => state);

  it("changes nothing without the two settings", async () => {
    routing = flow({ providers: ["claude-cli", "grok", "codex"] });
    limits = { claude: long(5), grok: long(30, 1), codex: 100 };
    expect(await listed()).toBe(
      "- code: codex (100% of the limit left, read 0 min ago, starts in the background); grok (30% of the limit left, read 0 min ago, starts in the background); claude-cli (5% of the limit left, read 0 min ago, starts in the background, skipped now)",
    );
    await sendMany(3);
    expect(clients()).toEqual(["codex", "grok"]);
    expect(states()).toEqual(["working", "working", "queued"]);
  });

  describe("with a weekly reserve", () => {
    const saving = (weekReserve: Routing["weekReserve"], extra: object = {}): Routing => ({
      ...flow({ providers: ["claude-cli", "codex", "grok"], pick: "order", ...extra }),
      weekReserve,
    });
    const pair = { providers: ["claude-cli", "codex"] };

    beforeEach(() => {
      routing = saving({ claude: 10 }, pair);
      limits = { claude: long(5) };
    });

    it.each([
      ["uses the week down to 1%", { claude: 10 }, () => long(1), true],
      ["uses the week below the common reserve when its own is 0", { claude: 0 }, () => long(1), true],
      ["stops at 0% of the week", { claude: 10 }, () => long(0), false],
      ["stops at the common reserve of the session", { claude: 10 }, () => long(50, null, 10), false],
      ["goes on just above the common reserve of the session", { claude: 10 }, () => long(5, null, 11), true],
      ["stops at the common reserve without a long window", { claude: 10 }, () => long(10, null, 100, "month"), false],
      ["stops at the common reserve of a typed limit", { claude: 10 }, () => typedReading(10, now), false],
      ["stops at the common reserve of the week when only another client has the setting", { codex: 10 }, () => long(10), false],
    ] as const)("%s", (_name, weekReserve, reading, expected) => {
      expect(isUsable("claude-cli", saving(weekReserve), currentLimits({ claude: reading() }, {}, now))).toBe(expected);
    });

    it("uses an agent with an unknown limit, and the month of Grok down to 1%", () => {
      const rules = saving({ claude: 10, grok: 10 });
      const month = (remaining: number) => isUsable("grok", rules, currentLimits({ grok: long(remaining, null, 100, "month") }, {}, now));
      expect(isUsable("claude-cli", rules, currentLimits({}, {}, now))).toBe(true);
      expect([month(1), month(0)]).toEqual([true, false]);
    });

    it.each(["order", "limit", "smart"])("puts a reserved agent last and keeps the order of the others with pick %s", async (pick) => {
      routing = saving({ claude: 50 }, { pick });
      limits = { claude: long(51), codex: 30, grok: 20 };
      expect(await order()).toEqual(["claude-cli", "codex", "grok"]);
      limits = { ...limits, claude: long(50) };
      expect(await order()).toEqual(["codex", "grok", "claude-cli"]);
      await send();
      expect(clients()).toEqual(["codex"]);
    });

    it.each([
      ["an unknown limit", (): typeof limits => ({})],
      ["a typed limit", (): typeof limits => ({ claude: 20 })],
      ["a month of another client than Grok", (): typeof limits => ({ claude: long(20, null, 100, "month") })],
      ["a low session", (): typeof limits => ({ claude: long(60, null, 20) })],
    ])("does not hold an agent back for %s", async (_name, given) => {
      routing = saving({ claude: 50 });
      limits = given();
      expect((await order())[0]).toBe("claude-cli");
      expect(await listed()).not.toContain("below weekly reserve");
    });

    it("counts the month of Grok", async () => {
      routing = saving({ grok: 50 }, { providers: ["grok", "codex"] });
      limits = { grok: long(50, null, 100, "month") };
      expect(await order()).toEqual(["codex", "grok"]);
    });

    it("names the agent below its reserve in the list, and no other", async () => {
      expect(await listed()).toBe(
        "- code: codex (limit unknown, starts in the background); claude-cli (5% of the limit left, read 0 min ago, starts in the background, below weekly reserve)",
      );
    });

    it("lets a queued task wait for a busy agent above its reserve", async () => {
      await send();
      expect((await send()).text).toContain("these agents are busy in this folder: codex. It starts");
      expect(clients()).toEqual(["codex"]);
      end(0);
      expect(clients()).toEqual(["codex", "codex"]);
    });

    it.each([
      ["paused", () => { routing = { ...routing, paused: ["codex"] }; }],
      ["out of limit", () => { limits = { ...limits, codex: 0 }; }],
      ["not connected", () => { routing = saving({ claude: 10 }, { providers: ["claude-cli", "opencode"] }); }],
    ])("starts a reserved agent when the only other one is %s", async (_name, change) => {
      change();
      await send();
      expect(clients()).toEqual(["claude"]);
    });

    it("starts a reserved agent for a waiting task once the busy one runs out of its limit", async () => {
      await sendMany(2);
      limits = { ...limits, codex: 0 };
      router.dispatch();
      expect(clients()).toEqual(["codex", "claude"]);
    });

    it("passes a task on to a reserved agent when the last other one failed", async () => {
      await send();
      end(0, { failure: "agent" });
      expect(clients()).toEqual(["codex", "claude"]);
    });

    it("starts agents in their order when all are below their reserve", async () => {
      routing = saving({ claude: 50, codex: 50 }, pair);
      limits = { claude: long(30), codex: long(40) };
      await sendMany(3);
      expect(clients()).toEqual(["claude", "codex"]);
      expect(states()).toEqual(["working", "working", "queued"]);
    });

    it("starts a reserved agent that the sender named", async () => {
      await send({ to: "claude-cli" });
      expect(clients()).toEqual(["claude"]);
    });

    it("sends a change back to its author that fell below its reserve", async () => {
      limits = {};
      await send({ check: "npm test" });
      end(0, { place: "C:/runs/a" });
      limits = { claude: long(5) };
      expect((await decide("redo", "again")).error).toBe(false);
      expect(launch.mock.calls[1]?.[0]).toMatchObject({ client: "claude", notes: "again" });
    });

    it("takes the open session of a reserved agent only without another one", async () => {
      routing = saving({ claude: 10 }, { ...pair, background: false });
      const own: Session = { ...lead, id: "claude-cli:1", source: "claude-cli" };
      sessions = [lead, own, worker];
      await send();
      sessions = [lead, own];
      await send();
      expect(router.snapshot().map(({ toSource }) => toSource)).toEqual(["codex", "claude-cli"]);
    });

    it("keeps a reserved agent last in Turbo, also when it is the least busy", async () => {
      turbo = true;
      routing = saving({ claude: 50 }, { pick: "smart" });
      limits = { claude: long(50) };
      await sendMany(4);
      expect(clients()).toEqual(["codex", "grok", "codex", "grok"]);
      expect((await order()).at(-1)).toBe("claude-cli");
    });

    it("gives a part of a manager to a free agent above its reserve, else to a reserved one rather than refuse", async () => {
      routing = {
        ...parseRouting({
          active: "f",
          flows: [{
            id: "f",
            main: "claude-desktop",
            pools: [
              { name: "team", providers: ["codex"], ask: false, background: true, delegate: true },
              { name: "code", providers: ["claude-cli", "grok"], pick: "order", ask: false, background: true },
            ],
          }],
        }),
        weekReserve: { claude: 10 },
      };
      const pass = () => router.call({ ...lead, id: "background:1", source: "codex" }, "send_task", { kind: "code", task: "Part" });
      await send({ kind: "team", delegate: true });
      await pass();
      await pass();
      expect(clients()).toEqual(["codex", "grok", "claude"]);
      expect((await pass()).error).toBe(true);
    });
  });

  describe("with expiring hours", () => {
    const failed: RunRecord = { at: 1_000_000, source: "grok", pool: "code", failure: "check", moved: false, ms: 1, tokens: null };

    beforeEach(() => {
      routing = { ...flow(), expiringHours: 12 };
      limits = { codex: 100, grok: long(30, 12) };
    });

    it.each(["week", "month"])("starts with Grok when its %s resets within the hours and 30%% is left", async (label) => {
      limits = { codex: 100, grok: long(30, 12, 100, label) };
      expect(await listed()).toBe(
        "- code: grok (30% of the limit left, read 0 min ago, starts in the background, limit resets soon); codex (100% of the limit left, read 0 min ago, starts in the background)",
      );
      await send();
      expect(clients()).toEqual(["grok"]);
    });

    it.each([
      ["29% is left", () => long(29, 1)],
      ["the reset is just outside the hours", () => long(90, 12 + 1 / 3600)],
      ["the time of the reset is unknown", () => long(90)],
      ["the reset has passed", () => long(90, -0.1)],
      ["the limit is typed", () => 90],
    ])("keeps today's order when %s", async (_name, reading) => {
      limits = { codex: 100, grok: reading() };
      expect(await order()).toEqual(["codex", "grok"]);
      expect(await listed()).not.toContain("resets soon");
    });

    it("keeps today's order when the limit is unknown or the hours are 0", async () => {
      limits = { codex: 100 };
      expect(await order()).toEqual(["codex", "grok"]);
      routing = flow();
      limits = { codex: 100, grok: long(90, 1) };
      expect(await order()).toEqual(["codex", "grok"]);
    });

    it("counts only a reset ahead of the given time and at most the hours away", () => {
      const [pool] = routing.flows[0]?.pools ?? [];
      if (pool === undefined) {
        throw new Error("no pool");
      }
      const at = (resetsAt: number | null) => {
        const grok = { remaining: 80, at: now, typed: false, windows: [{ label: "week", remaining: 80, resetsAt }] };
        return isExpiring(pool, "grok", routing, { ...currentLimits({}, {}, now), grok }, now);
      };
      expect([now - 1, now, now + 1, now + 12 * HOUR, now + 12 * HOUR + 1, null].map(at)).toEqual([false, false, true, true, false, false]);
    });

    it.each(["order", "limit"])("changes nothing with pick %s", async (pick) => {
      routing = { ...flow({ pick }), expiringHours: 12 };
      expect(await order()).toEqual(["codex", "grok"]);
      expect(await listed()).not.toContain("resets soon");
    });

    it("still weighs the past results of the agent", async () => {
      router = open({ history: { runs: [failed, failed] } });
      expect(await order()).toEqual(["codex", "grok"]);
    });

    it("does not bring an agent below its weekly reserve to the front", async () => {
      routing = { ...routing, weekReserve: { grok: 40 } };
      limits = { codex: 20, grok: long(35, 1) };
      expect(await order()).toEqual(["codex", "grok"]);
      expect(await listed()).toContain("below weekly reserve");
      expect(await listed()).not.toContain("resets soon");
    });

    it("stays with the leading agent in Turbo, however busy it is", async () => {
      turbo = true;
      await sendMany(3);
      expect(clients()).toEqual(["grok", "grok", "grok"]);
      expect(await order()).toEqual(["grok", "codex"]);
    });

    it("lists a busy leading agent first in Turbo when only a paused one ranks above it", async () => {
      turbo = true;
      routing = { ...flow({ providers: ["claude-cli", "grok", "codex"] }), expiringHours: 12, paused: ["claude"] };
      limits = { claude: 100, grok: long(30, 12), codex: 35 };
      router = open({ history: { runs: [failed, failed] } });
      await sendMany(2);
      expect(clients()).toEqual(["grok", "grok"]);
      expect(await order()).toEqual(["grok", "claude-cli", "codex"]);
    });

    it("shares the work by load in Turbo when another agent leads the ranking", async () => {
      turbo = true;
      router = open({ history: { runs: [failed, failed] } });
      await sendMany(3);
      expect(clients()).toEqual(["codex", "grok", "codex"]);
    });
  });
});

describe("a task that its agent does not finish", () => {
  it("moves to the next agent and tells what happened", async () => {
    await send();
    now += 60_000;
    end(0, { failure: "limit", report: "out of limit", tokens: 10, place: "C:/runs/a" });
    expect(clients()).toEqual(["codex", "grok"]);
    end(1, { report: "fixed", tokens: 5 });
    const text = await read();
    expect(text).toContain("grok finished task 1");
    expect(text).toContain("codex did not finish (limit): out of limit\nIts changes are in C:/runs/a");
    expect(router.snapshot()[0]).toMatchObject({ tokens: 15, failed: ["codex"] });
    expect(router.past().runs).toMatchObject([{ source: "codex", failure: "limit", moved: true, ms: 60_000, tokens: 10 }, { source: "grok", failure: null, moved: false }]);
  });

  it("keeps the reason in the MCP report when a stopped task is reopened after a restart", async () => {
    await send({ to: "codex" });
    end(0, { failure: "agent", stopReason: "permission", report: "Cannot write cart.txt" });
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(await read()).toContain("Stop reason: permission.");
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", stopReason: "permission", result: "Cannot write cart.txt" });
  });

  it("stays failed when nobody else may take it", async () => {
    await send({ to: "codex" });
    end(0, { failure: "agent", report: "broken" });
    expect(clients()).toEqual(["codex"]);
    expect(await read()).toContain("codex did not finish task 1");
    await send();
    end(1, { failure: "check" });
    expect(clients()).toHaveLength(2);
  });

  const exhausted = (resetsAt: number): Reading => ({ at: now, remaining: 0, windows: [{ label: "session", remaining: 0, resetsAt }] });

  const DAY = 86_400_000;
  const restarted = () => {
    router.stopAll();
    router = open(JSON.parse(JSON.stringify(router.saved())));
  };
  const waiting = async (count = 1) => {
    await Promise.all(Array.from({ length: count + 1 }, () => send({ to: "codex" })));
    limits = { codex: exhausted(now + 60_000) };
    end(0);
    expect(router.snapshot()[1]).toMatchObject({ state: "queued", waitUntil: now + 60_000 });
  };

  it("accepts new background work when all providers are exhausted and reports the first reset", async () => {
    limits = { codex: exhausted(now + 5000), grok: exhausted(now + 2000) };
    const sent = await send();
    expect(sent.error).toBe(false);
    expect(sent.text).toContain(`waits for a limit reset until ${new Date(now + 2000).toISOString()}`);
    expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitSince: now, waitUntil: now + 2000 });
    expect(clients()).toEqual([]);
    now += 2000;
    router.dispatch();
    expect(clients()).toEqual(["grok"]);
  });

  it("requires approval and waits only for an agent that supports the requested share", async () => {
    routing = flow({ decider: "user" });
    runners = { codex: OWN };
    limits = { codex: exhausted(now + 1000), grok: exhausted(now + 2000) };
    const request = { check: "npm test", share: ["var"] };
    confirm.mockResolvedValueOnce("deny");
    expect((await send(request)).error).toBe(true);
    expect(confirm).toHaveBeenCalledOnce();
    expect(router.snapshot()).toHaveLength(0);
    expect(rememberCheck).not.toHaveBeenCalled();
    expect((await send(request)).error).toBe(false);
    expect(router.snapshot()[0]).toMatchObject({ toSource: "grok", waitUntil: now + 2000 });
    router.stopAll();
  });

  it("refuses a part from a background agent even when a reset is known", async () => {
    routing = flow({ delegate: true });
    await send({ to: "codex", delegate: true });
    limits = { grok: exhausted(now + 1000) };
    const manager = { ...worker, id: "background:1" };
    const part = await router.call(manager, "send_task", { kind: "code", task: "Part", to: "grok" });
    expect(part).toMatchObject({ error: true, text: expect.stringContaining("Nobody can take this now") });
    expect(router.snapshot()).toHaveLength(1);
  });

  it("only waits for the requested agent within a day and never for a foreground session", async () => {
    limits = { codex: exhausted(now + DAY + 1), grok: exhausted(now + 1000) };
    expect((await send({ to: "codex" })).error).toBe(true);
    routing = flow({ background: false });
    sessions.push(worker);
    limits.codex = exhausted(now + DAY);
    expect((await send({ to: "codex" })).error).toBe(true);
    expect(router.snapshot()).toHaveLength(0);
    routing = flow();
    expect((await send({ to: "codex" })).error).toBe(false);
    expect(router.snapshot()[0]).toMatchObject({ wanted: "codex", waitUntil: now + DAY });
    router.stopAll();
  });

  it("keeps the original deadline while the recovered agent is busy and expires without another dispatch", async () => {
    await waiting(2);
    vi.useFakeTimers();
    try {
      now += 60_000;
      router.dispatch();
      expect(clients()).toEqual(["codex", "codex"]);
      expect(router.snapshot()[2]).toMatchObject({ state: "queued", waitUntil: now, waitSince: now - 60_000 });
      now += DAY - 60_000 + 1;
      vi.advanceTimersByTime(DAY - 60_000 + 1);
      expect(router.snapshot()[2]).toMatchObject({ failure: "nobody", result: expect.stringContaining("more than 24 hours") });
      end(1);
      expect(clients()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resumes a wait after a busy reset across a restart", async () => {
    await waiting(2);
    now += 60_000;
    router.dispatch();
    restarted();
    expect(router.snapshot()[2]?.state).toBe("queued");
    router.resume();
    expect(router.snapshot()[2]).toMatchObject({ state: "working", waitUntil: undefined });
  });

  it("requires a reading strictly newer than the wait to start early after a failed poll", async () => {
    await waiting();
    limits = {};
    for (const at of [now - 1, now]) {
      manual = { codex: typedReading(80, at) };
      router.dispatch();
      expect(clients()).toEqual(["codex"]);
    }
    now += 1;
    manual = { codex: typedReading(80, now) };
    router.dispatch();
    expect(clients()).toEqual(["codex", "codex"]);
  });

  it("keeps a queued task across restart and wakes it at reset", async () => {
    await waiting();
    vi.useFakeTimers();
    try {
      restarted();
      router.resume();
      now += 60000;
      vi.advanceTimersByTime(60000);
      expect(clients()).toEqual(["codex", "codex"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says until when a task waits, in English, and sends the lead back to other work", async () => {
    await waiting();
    expect(await read("2")).toBe(
      `Task 2 waits for a limit reset until ${new Date(now + 60_000).toISOString()} and starts by itself then. Carry on with other work; there is no need to ask about it before that time.`,
    );
  });

  it("starts a waiting task after a restart only once the app is ready", async () => {
    await waiting();
    now += 60_000;
    vi.useFakeTimers();
    try {
      restarted();
      vi.advanceTimersByTime(1000);
      router.dispatch();
      expect(clients()).toEqual(["codex"]);
      expect(router.snapshot()[1]?.state).toBe("queued");
      router.resume();
      expect(clients()).toEqual(["codex", "codex"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not start a waiting task just because the reading is missing", async () => {
    await waiting();
    limits = {};
    router.dispatch();
    expect(clients()).toEqual(["codex"]);
    expect(router.snapshot()[1]).toMatchObject({ state: "queued", waitUntil: now + 60_000 });
    now += 60_000;
    router.dispatch();
    expect(clients()).toEqual(["codex", "codex"]);
  });

  it("does not start a waiting task without a reading after a restart", async () => {
    await waiting();
    limits = {};
    vi.useFakeTimers();
    try {
      restarted();
      router.dispatch();
      expect(clients()).toEqual(["codex"]);
      router.resume();
      expect(clients()).toEqual(["codex"]);
      expect(router.snapshot()[1]).toMatchObject({ state: "queued", waitUntil: now + 60_000 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts a waiting task early with an agent that never has a reading", async () => {
    routing = flow({ providers: ["codex", "opencode"] });
    await send();
    limits = { codex: exhausted(now + 60_000) };
    end(0, { failure: "limit" });
    expect(router.snapshot()[0]?.state).toBe("queued");
    opencode = true;
    router.dispatch();
    expect(clients()).toEqual(["codex", "opencode"]);
  });

  it.each([
    ["the computer slept", () => router.dispatch()],
    ["a restart", () => {
      restarted();
      router.resume();
    }],
  ])("ends a task that waited over a day after %s instead of starting it late", async (_name, wake) => {
    await waiting();
    now += DAY + 1;
    wake();
    expect(clients()).toEqual(["codex"]);
    expect(router.snapshot()[1]).toMatchObject({ state: "failed", failure: "nobody", result: expect.stringContaining("more than 24 hours") });
  });

  it("gives a change sent back a new day to wait", async () => {
    await send({ to: "codex", check: "npm test" });
    limits = { codex: exhausted(now + 1000) };
    end(0, { failure: "limit" });
    now += 1000;
    router.dispatch();
    end(1, { place: "C:/runs/a" });
    now += DAY;
    await decide("redo", "Add prices");
    limits = { codex: exhausted(now + 1000) };
    end(2, { failure: "limit" });
    expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitSince: now, waitUntil: now + 1000 });
  });

  it("does not count waiting tasks as open ones, but limits them too", async () => {
    routing = flow({ providers: ["codex", "grok", "claude-cli"] });
    const sendTo = async (to: string, count: number) => (await Promise.all(Array.from({ length: count }, () => send({ to })))).filter(({ error }) => error);
    await waiting(7);
    expect(await sendTo("grok", 8)).toEqual([]);
    expect((await send({ to: "grok" })).text).toContain("Too many open tasks");
    limits = { ...limits, grok: exhausted(now + 60_000) };
    end(1);
    expect(await sendTo("claude-cli", 3)).toEqual([]);
    limits = { ...limits, claude: exhausted(now + 60_000) };
    router.dispatch();
    expect(router.snapshot().filter(({ waitUntil }) => waitUntil !== undefined)).toHaveLength(16);
    end(2, { failure: "limit" });
    expect(router.snapshot().filter(({ waitUntil }) => waitUntil !== undefined)).toHaveLength(17);
    expect((await send()).text).toContain("Too many tasks wait for a limit reset");
    router.cancel("2");
    expect((await send()).text).toContain("16 or more");
    router.cancel("3");
    expect((await send()).text).not.toContain("Too many");
  });

  describe("saving", () => {
    const onChange = vi.fn<() => void>();
    let kept: readonly RouterTask[];
    const save = () => {
      kept = parseTasks(asObject(JSON.parse(JSON.stringify(router.saved()))).tasks);
    };
    const statesOf = (tasks: readonly RouterTask[]) => tasks.map(({ id, state, waitUntil }) => [id, state, waitUntil]);
    const line = async (count: number) => {
      limits = { codex: exhausted(now + 60_000) };
      await Promise.all(Array.from({ length: count }, () => send({ to: "codex" })));
      onChange.mockClear();
    };

    beforeEach(() => {
      turbo = true;
      kept = [];
      onChange.mockReset().mockImplementation(save);
      router = open(undefined, onChange);
    });

    afterEach(() => {
      router.stopAll();
      vi.restoreAllMocks();
    });

    it("saves once when 80 waiting tasks get a new reset time", async () => {
      await line(80);
      limits = { codex: exhausted(now + 90_000) };
      router.dispatch();
      expect(router.snapshot().filter(({ waitUntil }) => waitUntil === now + 90_000)).toHaveLength(80);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(statesOf(kept)).toEqual(statesOf(router.snapshot()));
      router.dispatch();
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("saves once when 80 waiting tasks run out of time", async () => {
      await line(80);
      now += DAY + 1;
      router.dispatch();
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(statesOf(kept)).toEqual(statesOf(router.snapshot()));
      expect(kept.every(({ state }) => state === "failed")).toBe(true);
    });

    it("saves once when the session of 80 waiting tasks is gone", async () => {
      await line(80);
      leave();
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(statesOf(kept)).toEqual(statesOf(router.snapshot()));
      expect(kept.every(({ state }) => state === "failed")).toBe(true);
    });

    it("has a task on disk as working before its agent starts, and never saves an older state later", async () => {
      await line(12);
      const working: number[] = [];
      onChange.mockImplementation(() => {
        save();
        working.push(kept.filter(({ state }) => state === "working").length);
      });
      const early: string[] = [];
      launch.mockImplementation(({ id }) => {
        if (kept.find((task) => task.id === id)?.state !== "working") {
          early.push(id);
        }
        return () => {};
      });
      now += 60_000;
      limits = {};
      router.dispatch();
      expect(clients()).toHaveLength(12);
      expect(early).toEqual([]);
      expect(working).toEqual(working.toSorted((a, b) => a - b));
      expect(working.at(-1)).toBe(12);
    });

    it("has a new task, its report and a decision on disk before the answer", async () => {
      expect((await send({ check: "npm test" })).error).toBe(false);
      expect(kept[0]?.state).toBe("working");
      end(0, { place: "C:/runs/a" });
      expect(kept[0]).toMatchObject({ state: "done", decision: "wait" });
      await read();
      expect(kept[0]?.returned).toBe(true);
      await decide("accept");
      expect(kept[0]?.decision).toBe("accept");
    });

    it("saves what changed when a pass stops with an error", async () => {
      await line(2);
      now += 60_000;
      limits = {};
      launch.mockImplementationOnce(() => {
        throw new Error("no launch");
      });
      expect(() => router.dispatch()).toThrow("no launch");
      expect(statesOf(kept)).toEqual(statesOf(router.snapshot()));
    });

    it("still hands over a task and its report when saving or the panel fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      onChange.mockImplementation(() => {
        throw new Error("Object has been destroyed");
      });
      expect((await send()).error).toBe(false);
      end(0, { report: "All done" });
      expect(await read()).toContain("All done");
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("Object has been destroyed"));
    });

    it("still sends a task the user approved when its check cannot be remembered", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      routing = flow({ decider: "user" });
      rememberCheck.mockImplementationOnce(() => {
        throw new Error("EBUSY: config.json is locked");
      });
      expect((await send({ check: "npm test" })).error).toBe(false);
      expect(clients()).toHaveLength(1);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("EBUSY"));
    });
  });

  describe("when the last reading is older than the limit the agent reports", () => {
    beforeEach(() => {
      limits = { codex: 15 };
    });

    it("decides after a fresh reading", async () => {
      refreshLimits = () => {
        limits = { codex: exhausted(now + 60_000) };
        return Promise.resolve();
      };
      router = open();
      await send({ to: "codex" });
      end(0, { failure: "limit" });
      await vi.waitFor(() => expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitUntil: now + 60_000, failed: [] }));
    });

    it("decides with the old reading when the new one fails", async () => {
      refreshLimits = () => Promise.reject(new Error("offline"));
      router = open();
      await send({ to: "codex" });
      end(0, { failure: "limit" });
      await vi.waitFor(() => expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "limit" }));
    });

    it("does not wait for a reading without end", async () => {
      refreshLimits = () => new Promise(() => {});
      router = open();
      await send({ to: "codex" });
      vi.useFakeTimers();
      try {
        end(0, { failure: "limit" });
        expect(router.snapshot()[0]?.state).toBe("working");
        await vi.advanceTimersByTimeAsync(60_000);
        expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "limit" });
      } finally {
        vi.useRealTimers();
      }
    });

    it("drops the refresh timeout and ignores a late result on shutdown", async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      refreshLimits = () => promise;
      router = open();
      await send({ to: "codex" });
      vi.useFakeTimers();
      try {
        end(0, { failure: "limit" });
        expect(vi.getTimerCount()).toBe(1);
        router.stopAll();
        expect.soft(vi.getTimerCount()).toBe(0);
        const saved = router.saved();
        resolve();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(router.saved()).toEqual(saved);
      } finally {
        vi.useRealTimers();
      }
    });

    it("can be cancelled during the reading", async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      refreshLimits = () => promise;
      router = open();
      await send({ to: "codex" });
      end(0, { failure: "limit", report: "out of limit" });
      router.cancel("1");
      resolve();
      await vi.waitFor(() => expect(router.snapshot()[0]?.result).toContain("out of limit"));
      expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "user" });
      expect(clients()).toEqual(["codex"]);
    });
  });

  it("retries a limited worker without extending the original day", async () => {
    await send({ to: "codex" });
    limits = { codex: exhausted(now + 86400000) };
    end(0, { failure: "limit" });
    expect(router.snapshot()[0]?.state).toBe("queued");
    now += 86400000;
    router.dispatch();
    expect(clients()).toHaveLength(2);
    limits = { codex: exhausted(now + 1) };
    end(1, { failure: "limit" });
    expect(router.snapshot()[0]?.state).toBe("failed");
  });

  it("takes an earlier available alternative and supports cancellation", async () => {
    await send();
    await send({ to: "codex" });
    limits = { codex: exhausted(now + 5000), grok: exhausted(now + 2000) };
    end(0, { failure: "limit" });
    expect(router.snapshot()[0]).toMatchObject({ waitUntil: now + 2000 });
    router.cancel("2");
    now += 1;
    limits.grok = 90;
    router.dispatch();
    expect(clients()).toEqual(["codex", "grok"]);
    expect(router.snapshot()[1]?.failure).toBe("user");
  });

  it("waits until both blocking windows have reset and respects a pause", async () => {
    await send({ to: "codex" });
    await send({ to: "codex" });
    limits = { codex: { ...exhausted(now + 1000), windows: [
      ...exhausted(now + 1000).windows,
      { label: "week", remaining: 0, resetsAt: now + 3000 },
    ] } };
    end(0);
    expect(router.snapshot()[1]?.waitUntil).toBe(now + 3000);
    routing = { ...routing, paused: ["codex"] };
    router.dispatch();
    expect(router.snapshot()[1]).toMatchObject({ state: "failed", failure: "nobody" });
  });

  it("does not wait beyond a day for a queued task", async () => {
    await send({ to: "codex" });
    await send({ to: "codex" });
    limits = { codex: exhausted(now + 86400001) };
    end(0);
    expect(router.snapshot()[1]?.failure).toBe("nobody");
  });

  it.each([
    ["a window without a date", (): Reading => ({ at: now, remaining: 0, windows: [{ label: "session", remaining: 0, resetsAt: null }] })],
    ["a reading without windows", (): Reading => typedReading(0, now)],
  ])("does not wait for the reset of another provider for an agent out of limit with %s", async (_name, undated) => {
    limits = { codex: undated(), grok: exhausted(now + 3_600_000) };
    expect(await send({ to: "codex" })).toMatchObject({ error: true, text: expect.stringContaining("Nobody can take this now") });
    routing = flow({ ask: true });
    expect((await send()).error).toBe(false);
    expect(confirm.mock.calls[0]?.[1].title).toBe("→ grok / codex (code)");
    expect(router.snapshot()).toMatchObject([{ toSource: "grok", waitUntil: now + 3_600_000 }]);
    router.stopAll();
  });

  it("names in the approval every agent that may take a waiting task, the one with the first reset first", async () => {
    routing = { ...flow({ ask: true, providers: ["codex", "claude-cli", "grok"] }), paused: ["claude"] };
    limits = { codex: exhausted(now + 5000), grok: exhausted(now + 2000) };
    await send();
    expect(confirm.mock.calls[0]?.[1].title).toBe("→ grok / codex (code)");
    expect(router.snapshot()[0]).toMatchObject({ state: "queued", toSource: "grok", waitUntil: now + 2000 });
    now += 1;
    limits.codex = 90;
    router.dispatch();
    expect(clients()).toEqual(["codex"]);
  });

  describe("after an approval that named its agents", () => {
    const reopened = (change: (key: string, value: unknown) => unknown = (_key, value) => value) => {
      const saved: unknown = JSON.parse(JSON.stringify(router.saved(), change));
      router.stopAll();
      router = open(saved);
      router.resume();
    };
    const resumeClaude = () => {
      now += 1;
      routing = { ...routing, paused: [] };
      limits.claude = 90;
      router.dispatch();
    };
    const approved = async (extra: object = {}) => {
      routing = { ...flow({ ask: true, providers: ["claude-cli", "codex", "grok"] }), paused: ["claude"] };
      limits = { codex: exhausted(now + 5000), grok: exhausted(now + 2000) };
      await send(extra);
      expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitUntil: now + 2000 });
    };

    afterEach(() => {
      router.stopAll();
    });

    it("never gives the waiting task to an agent resumed later, also across a restart", async () => {
      await approved();
      expect(confirm.mock.calls[0]?.[1].title).toBe("→ grok / codex (code)");
      resumeClaude();
      reopened();
      expect(clients()).toEqual([]);
      expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitUntil: now + 1999 });
      now += 1999;
      router.dispatch();
      expect(clients()).toEqual(["grok"]);
    });

    it("keeps the agents for the next wait of a change sent back", async () => {
      await approved({ check: "npm test" });
      now += 2000;
      router.dispatch();
      end(0, { place: "C:/runs/a" });
      await decide("redo", "Add prices");
      limits = { codex: exhausted(now + 5000), grok: exhausted(now + 2000) };
      end(1, { failure: "limit" });
      resumeClaude();
      expect(clients()).toEqual(["grok", "grok"]);
      expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitUntil: now + 1999 });
    });

    it("waits only for a named agent when the task was approved before anyone had to wait", async () => {
      routing = flow({ ask: true });
      limits = { grok: exhausted(now + 1000) };
      await send();
      await send();
      expect(confirm.mock.calls[1]?.[1].title).toBe("→ codex (code)");
      limits = { ...limits, codex: exhausted(now + 5000) };
      end(0);
      expect(router.snapshot()[1]).toMatchObject({ state: "queued", waitUntil: now + 5000 });
    });

    it("lets a task that never waited move to an agent the approval did not name", async () => {
      routing = { ...flow({ ask: true }), paused: ["grok"] };
      await send();
      expect(confirm.mock.calls[0]?.[1].title).toBe("→ codex (code)");
      routing = { ...routing, paused: [] };
      end(0, { failure: "agent" });
      expect(clients()).toEqual(["codex", "grok"]);
    });

    it("loads a waiting task from an older ledger without the agents", async () => {
      await approved();
      reopened((key, value) => (key === "approved" ? undefined : value));
      expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitUntil: now + 2000 });
      now += 2000;
      router.dispatch();
      expect(clients()).toEqual(["grok"]);
    });

    it("leaves the choice open in a pool that does not ask", async () => {
      routing = { ...flow({ providers: ["claude-cli", "codex"] }), paused: ["claude"] };
      limits = { codex: exhausted(now + 5000) };
      await send();
      resumeClaude();
      expect(clients()).toEqual(["claude"]);
    });
  });

  describe("when the reset passes between two readings of the limits", () => {
    const readings = [1, 2, 3, 4];
    const passAfter = (reading: number) => {
      let left = reading;
      onLimitsRead = () => {
        left -= 1;
        if (left === 0) {
          now += 1000;
        }
      };
    };
    const lastAfterReset = () => {
      onLimitsRead = () => {};
      now += 1000;
      router.dispatch();
      return router.snapshot().at(-1);
    };

    afterEach(() => {
      router.stopAll();
    });

    it.each(readings)("keeps a queued task, reading %i", async (reading) => {
      await send({ to: "codex" });
      await send({ to: "codex" });
      limits = { codex: exhausted(now + 1000) };
      passAfter(reading);
      end(0);
      expect(lastAfterReset()).toMatchObject({ id: "2", state: "working" });
      expect(clients()).toEqual(["codex", "codex"]);
    });

    it.each(readings)("accepts a new task, reading %i", async (reading) => {
      limits = { codex: exhausted(now + 1000) };
      passAfter(reading);
      expect((await send({ to: "codex" })).error).toBe(false);
      expect(lastAfterReset()).toMatchObject({ id: "1", state: "working" });
      expect(clients()).toEqual(["codex"]);
    });

    it.each(readings)("keeps a task whose agent ran out of its limit, reading %i", async (reading) => {
      await send({ to: "codex" });
      limits = { codex: exhausted(now + 1000) };
      passAfter(reading);
      end(0, { failure: "limit" });
      expect(lastAfterReset()).toMatchObject({ id: "1", state: "working" });
      expect(clients()).toEqual(["codex", "codex"]);
    });
  });

  it("wakes the queue at once, and only once, when the reset passes while other tasks start", async () => {
    vi.useFakeTimers();
    try {
      limits = { codex: exhausted(now + 1000) };
      await send({ to: "codex" });
      await send({ to: "codex" });
      launch.mockImplementationOnce(() => {
        now += 1000;
        return () => {};
      });
      await send({ to: "grok" });
      expect(clients()).toEqual(["grok"]);
      const dispatch = vi.spyOn(router, "dispatch");
      vi.advanceTimersByTime(100);
      expect(clients()).toEqual(["grok", "codex"]);
      expect(router.snapshot()[1]?.state).toBe("queued");
      expect(dispatch).toHaveBeenCalledOnce();
    } finally {
      router.stopAll();
      vi.useRealTimers();
    }
  });

  it("waits for the reset of the blocking window when another window of the agent has no date but enough left", async () => {
    limits = { codex: { at: now, remaining: 0, windows: [...exhausted(now + 3_600_000).windows, { label: "week", remaining: 50, resetsAt: null }] } };
    expect((await send({ to: "codex" })).error).toBe(false);
    expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitUntil: now + 3_600_000 });
    router.stopAll();
  });

  describe("with a role, across a restart", () => {
    const sendAndWait = async (extra: object = {}) => {
      roles.set("tester", () => "Approved instructions\n");
      limits = { codex: exhausted(now + 60_000) };
      await send({ to: "codex", role: "tester", ...extra });
      expect(router.snapshot()[0]).toMatchObject({ state: "queued", waitUntil: now + 60_000 });
    };
    const resumeAtReset = () => {
      restarted();
      now += 60_000;
      router.resume();
    };

    it("starts with the approved instructions, which the ledger does not hold", async () => {
      await sendAndWait();
      expect(JSON.stringify(router.saved())).not.toContain("Approved instructions");
      resumeAtReset();
      expect(launch.mock.calls.map(([job]) => job.text)).toEqual(["Approved instructions\n\nFix the cart"]);
    });

    it.each([
      ["changed", () => roles.set("tester", () => "Other instructions")],
      ["removed", () => roles.delete("tester")],
    ])("stops with a clear reason when the role was %s", async (_name, change) => {
      await sendAndWait();
      change();
      resumeAtReset();
      expect(clients()).toEqual([]);
      expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "setup", result: expect.stringContaining("role of this task was changed or removed") });
    });

    it("loads a task from an older ledger, but does not start it without proof of the approved instructions", async () => {
      await sendAndWait();
      const old: unknown = JSON.parse(JSON.stringify(router.saved(), (key, value: unknown) => (key === "roleHash" ? undefined : value)));
      router.stopAll();
      router = open(old);
      expect(router.snapshot()[0]).toMatchObject({ state: "queued", role: "tester" });
      resumeAtReset();
      expect(clients()).toEqual([]);
      expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "setup" });
    });

    it("starts a change sent back with the instructions read for that round", async () => {
      await sendAndWait({ check: "npm test" });
      now += 60_000;
      router.dispatch();
      end(0, { place: "C:/runs/a" });
      restarted();
      roles.set("tester", () => "Newer instructions");
      await decide("redo", "Add prices");
      limits = { codex: exhausted(now + 60_000) };
      end(1, { failure: "limit" });
      resumeAtReset();
      expect(launch.mock.calls[2]?.[0].text).toBe("Newer instructions\n\nFix the cart");
    });
  });

  describe("when the agent fails after the reset and the next one is busy", () => {
    const failAfterReset = async () => {
      await send({ to: "grok" });
      limits = { codex: exhausted(now + 1000), grok: exhausted(now + 5000) };
      await send();
      now += 1000;
      limits = {};
      router.dispatch();
      end(1, { failure: "agent" });
      expect(clients()).toEqual(["grok", "codex"]);
      expect(router.snapshot()[1]).toMatchObject({ state: "queued", failed: ["codex"], waitSince: now - 1000, waitUntil: undefined });
    };

    beforeEach(async () => {
      vi.useFakeTimers();
      await failAfterReset();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("ends the task a day after its wait began without another dispatch", () => {
      now += DAY - 1000;
      vi.advanceTimersByTime(DAY - 1000);
      expect(router.snapshot()[1]?.state).toBe("queued");
      now += 1;
      vi.advanceTimersByTime(1);
      expect(router.snapshot()[1]).toMatchObject({ failure: "nobody", result: expect.stringContaining("more than 24 hours") });
    });

    it("keeps the task across a restart and starts it once the app is ready", () => {
      restarted();
      router.dispatch();
      expect(router.snapshot()[1]?.state).toBe("queued");
      expect(clients()).toHaveLength(2);
      router.resume();
      expect(clients()).toEqual(["grok", "codex", "grok"]);
    });

    it("does not start the task when the restart comes over a day after its wait began", () => {
      now += DAY;
      restarted();
      router.resume();
      expect(clients()).toHaveLength(2);
      expect(router.snapshot()[1]).toMatchObject({ failure: "nobody", result: expect.stringContaining("more than 24 hours") });
    });
  });

  it("ends in the queue when the pool is gone or reset time is unknown", async () => {
    await send({ to: "codex" });
    await send({ to: "codex" });
    limits = { codex: 2 };
    end(0);
    expect(router.snapshot()[1]).toMatchObject({ state: "failed", failure: "nobody" });
    limits = {};
    await send({ to: "codex" });
    await send({ to: "codex" });
    routing = parseRouting({});
    router.dispatch();
    expect(router.snapshot()[3]).toMatchObject({ failure: "nobody" });
  });

  it("ends when the limit of an open session runs out", async () => {
    routing = flow({ background: false });
    sessions = [lead, { ...worker, id: "codex:idle", state: "idle" }, worker];
    await send();
    expect(router.snapshot()[0]?.to).toBe(worker.id);
    expect(router.onStop(worker, "", false)).toContain("Fix the cart");
    router.limitHit(worker.id);
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "limit" });
  });
});

describe("results", () => {
  it("keep the end of a long report and the place of the changes", async () => {
    await send();
    end(0, { report: `start ${"x".repeat(20_000)} the end`, place: "C:/runs/a" });
    const text = await read();
    expect(text).toContain("start x");
    expect(text).toContain("characters left out");
    expect(text).toContain("the end");
    expect(text).toContain("C:/runs/a");
    expect(shorten("y".repeat(9000)).length).toBeLessThanOrEqual(8000);
  });

  it("outlive a restart, and open tasks end", async () => {
    await send();
    end(0, { report: "kept" });
    await send();
    launch.mock.calls[1]?.[2]("C:/runs/b");
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(await read()).toContain("kept");
    const text = await read("2");
    expect(text).toContain("Whipster was closed");
    expect(text).toContain("C:/runs/b");
    expect((await send()).text).toContain("Task 3");
    expect(router.past().runs.map(({ failure }) => failure)).toEqual([null, "restart"]);
  });

  it("keep the original interruption time when Whipster restarts twice without further work", async () => {
    await send();
    let saved = router.saved();
    const interruptedAt = now + 1000;
    now = interruptedAt;
    router = open(saved, () => {
      saved = router.saved();
    });
    await Promise.resolve();
    now += 5000;
    router = open(saved);
    expect(router.snapshot()).toMatchObject([{ state: "failed", failure: "restart", endedAt: interruptedAt }]);
    expect(router.past().runs).toMatchObject([{ failure: "restart", at: interruptedAt, ms: 1000 }]);
  });

  it("stay until they are read, then only the latest thirty", async () => {
    await send();
    end(0);
    const [task] = router.snapshot();
    const many = Array.from({ length: 50 }, (_, index) => ({ ...task, id: String(index), returned: index > 0 }));
    const kept = trimmed(parseTasks(many), now).map(({ id }) => id);
    expect(kept).toHaveLength(31);
    expect(kept[0]).toBe("0");
    expect(trimmed(parseTasks(many), now + 8 * 86_400_000)).toHaveLength(30);
    const waiting = parseTasks(many.map((task) => Object.assign({}, task, { decision: "wait" })));
    expect(trimmed(waiting, now + 40 * 86_400_000)).toHaveLength(waiting.length);
    expect(parseTasks([null, { id: "1" }])).toEqual([]);
  });
});

describe("the check command", () => {
  it.each(["npx --yes any-package", "npx some-pkg", "npm test && npm exec some-pkg"])(
    "leaves the task unsent when the user declines %s proposed by the lead",
    async (check) => {
      confirm.mockResolvedValue("deny");
      const { text } = await send({ check });
      expect(text).toContain("The user did not approve");
      expect(router.snapshot()).toEqual([]);
    },
  );

  it("starts without a question when the lead decides and the command is plain", async () => {
    await send({ check: "npm ci && npm test" });
    expect(confirm).not.toHaveBeenCalled();
    await send({ check: "npm test; curl example.com" });
    await send({ check: "cat ../.env" });
    await send({ check: "npx vitest --config=/outside/file" });
    await send({ check: "npx vitest --config=d:/outside/file" });
    ["1", "2"].forEach((id) => router.cancel(id));
    await send({ check: "tar -tf/outside/archive.tar" });
    expect(confirm).toHaveBeenCalledTimes(5);
    await send({ check: "npm run test:unit --filter=@shop/cart" });
    expect(confirm).toHaveBeenCalledTimes(5);
  });

  it.each([
    ".venv/bin/pytest",
    "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt",
    "uv run --with pytest pytest",
    "cd server && uv run pytest",
    "bash scripts/check.sh",
    "ansible-lint",
    "shellcheck x.sh",
    "docker compose config",
  ])("starts %s without a window when an agent decides", async (check) => {
    confirm.mockResolvedValue("nobody");
    expect((await send({ check })).error).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(launch.mock.calls[0]?.[0].check).toBe(check);
  });

  it.each([
    ["sudo npm test", "sudo"],
    ["npm test | tee log", "|"],
    ["bash scripts/deploy.sh", "scripts/deploy.sh"],
    ["pytest ../other", "../other"],
  ])("refuses %s without a window, names the word and asks for a corrected check first", async (check, word) => {
    confirm.mockResolvedValue("nobody");
    const { text, error } = await send({ check });
    expect(error).toBe(true);
    expect(text).toContain(`because "${word}" `);
    expect(text).toContain("Correct the check and send the task again.");
    expect(text).not.toContain("Send it again with a pool");
    expect(launch).not.toHaveBeenCalled();
    expect((await send({ check: "npm test" })).error).toBe(false);
  });

  it("gives the reason in the approval request but not in the task", async () => {
    await send({ check: "npm test | tee log" });
    expect(confirm.mock.calls[0]?.[1]).toMatchObject({ remembers: true, detail: expect.stringContaining('because "|" is shell syntax') });
    expect(launch.mock.calls[0]?.[0].check).toBe("npm test | tee log");
    expect(router.snapshot()[0]?.text).toBe("Fix the cart\n\n$ npm test | tee log");
  });

  it("is asked about as before when the user decides or the pool asks", async () => {
    routing = flow({ decider: "user" });
    await send({ check: "bash scripts/check.sh" });
    await send({ check: "npm test | tee log" });
    routing = flow({ ask: true });
    await send({ check: "npm test" });
    await send({ check: "npm test | tee log" });
    expect(confirm.mock.calls.map(([, { detail }]) => detail)).toEqual([
      "Fix the cart\n\n$ bash scripts/check.sh",
      "Fix the cart\n\n$ npm test | tee log",
      "Fix the cart\n\n$ npm test",
      "Fix the cart\n\n$ npm test | tee log",
    ]);
    routing = flow({ decider: "user" });
    confirm.mockResolvedValue("nobody");
    expect(await send({ check: "ansible-lint" })).toMatchObject({ error: true, text: expect.stringContaining("nobody can approve") });
  });

  it("is asked about when it changes the repository, goes outward or installs globally", async () => {
    await send({ check: "git reset --hard" });
    await send({ check: "npm run deploy:prod" });
    await send({ check: "npm publish" });
    await send({ check: "npm install -g typescript" });
    expect(confirm).toHaveBeenCalledTimes(4);
  });

  it("is asked about once per folder when the user decides", async () => {
    routing = flow({ decider: "user" });
    await send({ check: "npm test" });
    expect(confirm.mock.calls[0]?.[1].remembers).toBe(true);
    expect(rememberCheck).toHaveBeenCalledWith(FOLDER, "npm test");
    await send({ check: "npm run known" });
    expect(confirm).toHaveBeenCalledTimes(1);
    const { checks } = parseSettings({ checks: [checkLine("C:\\Work\\shop", "npm test")] });
    expect([isKnownCheck(checks, FOLDER, "npm test"), isKnownCheck(checks, FOLDER, "npm test2"), isKnownCheck(["x"], FOLDER, "x")]).toEqual([true, false, false]);
  });

  it("starts new commands and work with output without asking when the user turned the question off, unless the pool asks", async () => {
    askCommands = false;
    await send({ check: "node own-check.mjs" });
    await send({ output: "var/research/" });
    expect(confirm).not.toHaveBeenCalled();
    expect(rememberCheck).not.toHaveBeenCalled();
    expect(launch.mock.calls.map(([job]) => [job.check, job.output])).toEqual([["node own-check.mjs", ""], ["", "var/research/"]]);
    routing = flow({ ask: true });
    await send({ check: "node other-check.mjs" });
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("asks once per folder before an agent runs commands and writes results", async () => {
    const { text } = await send({ output: "var/research/" });
    expect(text).toContain("started in the background");
    expect(confirm.mock.calls[0]?.[1]).toMatchObject({ remembers: true, detail: expect.stringContaining("(run: commands and network) → var/research/") });
    expect(rememberCheck).toHaveBeenCalledWith(FOLDER, "(run: commands and network)");
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ output: "var/research/", check: "", share: [] });
    expect(parseTasks(asObject(router.saved()).tasks)[0]).toMatchObject({ output: "var/research/", share: [] });
  });

  it("skips an agent with its own command for shared folders", async () => {
    runners = { codex: OWN };
    await send({ check: "npm run known", share: ["var"] });
    end(0, { failure: "limit" });
    expect(clients()).toEqual(["grok"]);
  });

  it("checks custom commands again after approval for shared folders", async () => {
    routing = flow({ ask: true });
    runners = {};
    confirm.mockImplementationOnce(async () => {
      runners = { codex: OWN };
      return "allow";
    });
    await send({ check: "npm run known", share: ["var"] });
    expect(clients()).toEqual(["grok"]);
  });

  it.each(["", "codex"])("refuses share before asking or launching with to='%s'", async (to) => {
    routing = flow({ ask: true });
    if (to !== "") {
      runners = { codex: OWN };
    }
    const result = await send({ to, check: "npm test", share: ["var"] });
    expect(result).toEqual({ error: true, text: expect.stringContaining("Send without share") });
    expect(confirm).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it("keeps an agent with its own command without share", async () => {
    runners = { codex: OWN };
    await send({ check: "npm run known" });
    expect(clients()).toEqual(["codex"]);
  });

  it("links the shared folders and says so", async () => {
    runners = {};
    await send({ check: "npm run known", share: ["var/", ".venv", "var"] });
    expect(confirm).not.toHaveBeenCalled();
    expect(launch.mock.calls[0]?.[0].share).toEqual(["var", ".venv"]);
    expect(briefOf({ ...launch.mock.calls[0]![0], place: "" }, true)).toContain("linked from the project, not copied: var, .venv");
  });

  it("refuses output and share that do not fit", async () => {
    const wrong = [
      { output: "var/out", check: "npm test" },
      { output: "../elsewhere" },
      { output: "C:/elsewhere" },
      { output: "/etc" },
      { share: ["var"] },
      { share: ["var/../.."], check: "npm test" },
      { share: Array.from({ length: 9 }, (_item, at) => `d${at}`), check: "npm test" },
    ];
    const answers = await Promise.all(wrong.map((extra) => send(extra)));
    answers.forEach((answer) => expect(answer).toMatchObject({ error: true, text: expect.stringMatching(/^Give (output|share)/u) }));
    routing = flow({ background: false });
    sessions = [lead, worker];
    expect((await send({ output: "var/out" })).text).toContain("only for pools that work in the background");
    expect(launch).not.toHaveBeenCalled();
  });

  describe("with a command that prepares the worktree", () => {
    const task = () => router.snapshot()[0];
    const given = { prepare: "npm ci", check: "npm test" };

    beforeEach(() => {
      runners = {};
    });

    it("starts without a question when an agent decides, and shows it on the task and to the agent", async () => {
      expect((await send({ ...given, prepare: "  npm ci " })).error).toBe(false);
      expect(confirm).not.toHaveBeenCalled();
      expect(launch.mock.calls[0]?.[0]).toMatchObject(given);
      expect(task()).toMatchObject({ ...given, text: "Fix the cart\n\nprepare: $ npm ci\n\n$ npm test" });
    });

    it("is asked about once, with the check, when the user decides, and both are remembered", async () => {
      routing = flow({ decider: "user" });
      await send(given);
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm.mock.calls[0]?.[1]).toMatchObject({ remembers: true, detail: "Fix the cart\n\nprepare: $ npm ci\n\n$ npm test" });
      expect(rememberCheck.mock.calls).toEqual([[FOLDER, "npm test"], [FOLDER, "npm ci"]]);
      await send({ prepare: "npm run known", check: "npm run known" });
      expect(confirm).toHaveBeenCalledTimes(1);
      await send({ prepare: "npm ci", check: "npm run known" });
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(rememberCheck.mock.calls.slice(2)).toEqual([[FOLDER, "npm ci"]]);
    });

    it("follows the rules of a check and says which command broke one", async () => {
      await send({ ...given, prepare: "npm install left-pad" });
      expect(confirm.mock.calls[0]?.[1]).toMatchObject({ remembers: true, detail: expect.stringContaining('The prepare command needs approval because "left-pad" can install') });
      expect(rememberCheck.mock.calls).toEqual([[FOLDER, "npm install left-pad"]]);
      confirm.mockResolvedValue("nobody");
      const refused = await send({ ...given, prepare: "sudo npm ci" });
      expect(refused).toEqual({ error: true, text: expect.stringMatching(/The prepare command needs approval because "sudo" .+Correct the prepare command and send the task again/u) });
      expect((await send({ prepare: "npm ci | tee log", check: "npm test | tee log" })).text).toMatch(/The check needs .+\nThe prepare command needs .+Correct the check/u);
      expect(launch).toHaveBeenCalledTimes(1);
    });

    it("is not started when the user refuses it", async () => {
      routing = flow({ decider: "user" });
      confirm.mockResolvedValue("deny");
      expect((await send(given)).error).toBe(true);
      expect(rememberCheck).not.toHaveBeenCalled();
      expect(launch).not.toHaveBeenCalled();
    });

    it("is refused when it is too long, has two lines, comes without a check or goes to an open session", async () => {
      const limit = "Give a prepare command in one line of at most 200 characters.";
      expect(await send({ ...given, prepare: "a".repeat(201) })).toEqual({ error: true, text: `${limit} This one has 201.` });
      expect(await send({ ...given, prepare: "npm ci\nnpm test" })).toEqual({ error: true, text: limit });
      const alone = await Promise.all([{}, { output: "var/out" }].map((extra) => send({ prepare: "npm ci", ...extra })));
      alone.forEach((answer) => expect(answer).toEqual({ error: true, text: expect.stringContaining("Give prepare only with check") }));
      routing = flow({ background: false });
      sessions = [lead, worker];
      expect((await send(given)).text).toBe("prepare is only for pools that work in the background.");
      expect(router.snapshot()).toEqual([]);
    });

    it("skips an agent with its own command and is refused before asking when there is no other", async () => {
      routing = flow({ ask: true });
      runners = { codex: OWN };
      await send(given);
      expect(clients()).toEqual(["grok"]);
      confirm.mockClear();
      expect(await send({ ...given, to: "codex" })).toEqual({ error: true, text: expect.stringContaining("Cannot use prepare with codex") });
      expect((await send({ ...given, to: "codex", share: ["var"] })).text).toContain("Send without share and prepare");
      expect(confirm).not.toHaveBeenCalled();
    });

    it("checks custom commands again after approval", async () => {
      routing = flow({ ask: true });
      confirm.mockImplementationOnce(async () => {
        runners = { codex: OWN };
        return "allow";
      });
      await send(given);
      expect(clients()).toEqual(["grok"]);
    });

    it("ends the task when it fails, without another agent, and reports the end of the output", async () => {
      await send(given);
      const checkFailure = { step: "npm ci", code: 1, signal: null, timedOut: false, output: "ENOTFOUND registry" };
      end(0, { failure: "setup", report: "The worktree could not be prepared.", checkFailure });
      expect(clients()).toEqual(["codex"]);
      expect(task()).toMatchObject({ state: "failed", failure: "setup", decision: null, place: "", tokens: null });
      expect(await read()).toMatch(/did not finish task 1[^]+could not be prepared\.\n\nFailed step: npm ci\nResult: exit code 1\nEnd of the output:\nENOTFOUND registry/u);
    });

    it("goes with the task to the next agent after a limit and back with a redo", async () => {
      await send(given);
      end(0, { failure: "limit", place: "C:/runs/a" });
      expect(launch.mock.calls[1]?.[0]).toMatchObject({ ...given, client: "grok", place: "C:/runs/a", unfinished: true });
      end(1, { place: "C:/runs/a" });
      await decide("redo", "Add prices");
      expect(launch.mock.calls[2]?.[0]).toMatchObject({ ...given, place: "C:/runs/a", notes: "Add prices" });
    });

    it("is kept in tasks.json, and a file from before it loads as it did", async () => {
      await send(given);
      const [saved] = JSON.parse(JSON.stringify(asObject(router.saved()).tasks)) as Record<string, unknown>[];
      expect(open({ tasks: [saved] }).snapshot()[0]).toMatchObject(given);
      const { prepare: _prepare, ...old } = saved ?? {};
      const [loaded] = open({ tasks: [old] }).snapshot();
      expect(loaded).toMatchObject({ id: "1", check: "npm test" });
      expect(loaded).not.toHaveProperty("prepare");
    });

    it("never takes a half-prepared worktree for a change or for earlier work after a restart", async () => {
      const copy = "C:/runs/new";
      const leftNote = (place: string) => (place === copy ? "A program may still run." : "");
      const named = `A program may still run. The worktree was not ready, so no agent worked in it. It stays in ${copy}`;
      const saved = (): unknown => JSON.parse(JSON.stringify(router.saved()));
      await send(given);
      launch.mock.calls[0]?.[2](copy, true);
      const crashed = { state: "failed", failure: "restart", decision: null, place: "" };
      expect(open(saved(), undefined, { leftNote }).snapshot()[0]).toMatchObject({ ...crashed, earlier: named });
      expect(open(saved()).snapshot()[0]).toMatchObject({ ...crashed, earlier: "" });
      router.stopAll();
      end(0, { failure: "setup" });
      router = open(saved(), undefined, { leftNote });
      router.resume();
      expect(launch.mock.calls[1]?.[0]).toMatchObject({ ...given, place: "" });
      expect(launch.mock.calls[1]?.[0]).not.toHaveProperty("unfinished");
      expect(task()).toMatchObject({ state: "working", earlier: expect.stringContaining(named) });
      launch.mock.calls[1]?.[2]("C:/runs/a", true);
      launch.mock.calls[1]?.[2]("C:/runs/a");
      expect(open(saved()).snapshot()[0]).toMatchObject({ failure: "restart", decision: "wait", place: "C:/runs/a" });
    });

    it("keeps the earlier change open to a decision when a new worktree for it was not ready", async () => {
      await send(given);
      end(0, { place: "C:/runs/a" });
      await decide("redo", "Add prices");
      launch.mock.calls[1]?.[2]("C:/runs/b", true);
      router = open(router.saved());
      expect(task()).toMatchObject({ failure: "restart", decision: "wait", place: "C:/runs/a" });
    });

    it("is explained by list_agents", async () => {
      const { text } = await router.call(lead, "list_agents", {});
      expect(text).toContain("200 for a check or a prepare command.");
      expect(text).toContain("Give prepare, one command such as npm ci, and Whipster runs it there before the agent starts");
      routing = flow({ background: false });
      expect((await router.call(lead, "list_agents", {})).text).not.toContain("Give prepare");
    });
  });

  it("does not call silence a refusal", async () => {
    routing = flow({ decider: "user" });
    confirm.mockImplementationOnce(() => {
      now += 45_000;
      return Promise.resolve("expired");
    });
    const { text, error } = await send({ check: "npm test" });
    expect(error).toBe(true);
    expect(text).toContain("This is not a refusal");
    expect(rememberCheck).not.toHaveBeenCalled();
    expect(router.past().answers).toEqual([{ at: now, answer: "expired", ms: 45_000 }]);
  });
});

describe("reading a change", () => {
  const ask = (args: object = {}, from: Session = lead) => router.call(from, "read_change", { id: "1", ...args });
  const long = Array.from({ length: 5000 }, (_, at) => `+line ${at}\n`).join("");

  beforeEach(async () => {
    await send({ check: "npm test" });
    end(0, { place: "C:/runs/a" });
  });

  it("is named in the report and gives the pages of the change with one seal, which goes on to the decision", async () => {
    expect(await read()).toContain("Read all pages of it with read_change and id 1, then call decide_change with id 1 and the seal from read_change");
    readChange.mockResolvedValue({ seal: "tree-1", text: long });
    const readFrom = async (offset: number): Promise<string> => {
      const { text, error } = await ask({ offset });
      expect(error).toBe(false);
      expect(text).toContain("\nSeal: tree-1\n");
      const next = /^Next page: call read_change with id 1 and offset (\d+)\.$/mu.exec(text)?.[1];
      return text.slice(text.indexOf("\n\n") + 2) + (next === undefined ? "" : await readFrom(Number(next)));
    };
    expect(await readFrom(0)).toBe(long);
    await router.call(lead, "decide_change", { id: "1", verdict: "accept", seal: "tree-1" });
    expect(settle).toHaveBeenCalledWith(FOLDER, "C:/runs/a", "accept", "tree-1");
  });

  it("starts again when the change was edited between two pages or files", async () => {
    const again = { error: true, text: expect.stringContaining("Read it again from the start") };
    expect(await ask({ offset: 5 })).toEqual(again);
    readChange.mockResolvedValue({ seal: "tree-1", text: long });
    await ask();
    readChange.mockResolvedValue({ seal: "tree-2", text: long });
    expect(await ask({ offset: 5 })).toEqual(again);
    expect(await ask({ file: "yarn.lock" })).toEqual(again);
    expect((await ask()).text).toContain("Seal: tree-2");
    expect(await ask({ file: "yarn.lock" })).toMatchObject({ error: false, text: expect.stringContaining('call read_change with id 1, file "yarn.lock" and offset') });
  });

  it("is refused to other sessions, for the user's changes and after the decision", async () => {
    const refused = { error: true, text: "No change of yours waits for a decision under this id." };
    expect(await ask({}, worker)).toEqual(refused);
    sessions = [lead, { ...lead, id: "claude-desktop:2" }];
    expect(await ask({}, { ...lead, id: "claude-desktop:2" })).toEqual(refused);
    expect((await ask({}, { ...lead, id: "background:1", source: "codex" })).error).toBe(true);
    routing = flow({ decider: "user" });
    expect((await ask()).text).toContain("The user decides");
    routing = flow();
    await decide("accept");
    expect(await ask()).toEqual(refused);
    expect(readChange).not.toHaveBeenCalled();
  });

  it("refuses a file outside the change, a wrong offset and a worktree that cannot be read", async () => {
    expect((await ask({ offset: -1 })).error).toBe(true);
    expect((await ask({ offset: "next" })).error).toBe(true);
    expect(readChange).not.toHaveBeenCalled();
    await ask();
    expect((await ask({ offset: 500 })).text).toContain("nothing at this offset");
    readChange.mockResolvedValue({ seal: "tree-1", text: null });
    expect(await ask({ file: "../secret.txt" })).toEqual({ error: true, text: expect.stringContaining("not part of the change") });
    realPath.mockReturnValue(null);
    expect((await ask()).text).toContain("no longer available");
    expect(router.snapshot()[0]).toMatchObject({ decision: null, place: "" });
  });

  it("keeps the words of Git out of the answer and writes them to the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      readChange.mockRejectedValue(new Error("fatal: cannot open 'C:/Users/someone/private/index'"));
      const { text, error } = await ask();
      expect(error).toBe(true);
      expect(text).toContain("The change could not be read.");
      expect(text).not.toMatch(/fatal|someone/u);
      expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("C:/Users/someone/private/index"));
      expect(router.snapshot()[0]).toMatchObject({ decision: "wait", place: "C:/runs/a" });
    } finally {
      log.mockRestore();
    }
  });

  it.each(["accept", "reject", "redo"])("lets the kept text go after %s, but not while the change still waits", async (verdict) => {
    await ask();
    settle.mockRejectedValueOnce(new Error("does not fit"));
    await decide("accept");
    expect(forgetChange).not.toHaveBeenCalled();
    await decide(verdict, "Fix the test");
    expect(forgetChange).toHaveBeenCalledExactlyOnceWith("C:/runs/a");
  });

  it("waits for no decision that is being made, and a seal never stops a rejection", async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    settle.mockReturnValueOnce(promise);
    const decided = router.call(lead, "decide_change", { id: "1", verdict: "reject", seal: "old" });
    expect((await ask()).text).toContain("being decided already");
    resolve("put aside");
    expect((await decided).error).toBe(false);
    expect(settle).toHaveBeenCalledWith(FOLDER, "C:/runs/a", "reject", undefined);
  });

  it("never takes an unusable seal for a missing one", async () => {
    await router.call(lead, "decide_change", { id: "1", verdict: "accept", seal: 5 });
    expect(settle).toHaveBeenCalledWith(FOLDER, "C:/runs/a", "accept", "");
  });
});

describe("a decision about a change", () => {
  const changed = { place: "C:/runs/a" };
  const work = async () => {
    await send({ check: "npm test" });
    end(0, changed);
  };

  it.each(["check", "restart"])("after %s the lead can reject a retained change but cannot accept it before a passing check", async (failure) => {
    await send({ check: "npm test" });
    if (failure === "restart") {
      launch.mock.calls[0]?.[2](changed.place);
      router = open(router.saved());
    } else {
      end(0, { ...changed, failure: "check" });
    }
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure, decision: "wait", ...changed });
    expect(await read()).toContain("redo");
    expect(await decide("accept")).toMatchObject({ error: true, text: expect.stringContaining("check has not passed") });
    expect(router.snapshot()[0]).toMatchObject({ decision: "wait", ...changed });
    await decide("reject");
    expect(router.snapshot()[0]).toMatchObject({ decision: "reject", place: "" });
  });

  it("says in the report after a restart that a program may still change the files", async () => {
    await send({ check: "npm test" });
    launch.mock.calls[0]?.[2](changed.place);
    router = open(router.saved(), undefined, { leftNote: (place) => (place === changed.place ? "A program may still run." : "") });
    expect(router.snapshot()[0]).toMatchObject({ failure: "restart", decision: "wait", ...changed });
    expect(await read()).toContain("Whipster was closed before this task ended.\nA program may still run.");
  });

  it("names redo with notes and reject as the way out of a failed check, and where the change stays", async () => {
    await send({ check: "npm test" });
    end(0, { ...changed, failure: "check" });
    expect(await decide("accept")).toEqual({
      error: true,
      text: "The check has not passed, so the change cannot be accepted. Send it back with verdict redo and notes, or put it aside with verdict reject. To accept it anyway, use verdict accept with override and your reason. It stays in C:/runs/a",
    });
    expect(settle).not.toHaveBeenCalled();
  });

  it("tells the lead that the check could not run, apart from a failed one", async () => {
    await send({ check: "npm test" });
    end(0, { ...changed, failure: "check-not-run", report: "Check could not run" });
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "check-not-run", decision: "wait", ...changed });
    const text = await read();
    expect(text).toContain("The check could not run, so it says nothing about the change.");
    expect(text).toContain("accept needs override with your reason");
    expect(text).not.toContain("check has not passed");
    expect(clients()).toEqual(["codex"]);
  });

  it("tells the lead that the check timed out and keeps the change for a decision", async () => {
    await send({ check: "npm test" });
    const checkFailure = { step: "npm test", code: null, signal: "SIGTERM", timedOut: true, output: "waiting" };
    end(0, { ...changed, failure: "check-timeout", report: "Check timed out", checkFailure });
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "check-timeout", decision: "wait", ...changed });
    const text = await read();
    expect(text).toContain("The check timed out, so it has not passed.");
    expect(text).toContain("Failed step: npm test\nResult: ran out of time\nEnd of the output:\nwaiting");
    expect(text).toContain("accept needs override with your reason");
    expect(clients()).toEqual(["codex"]);
  });

  describe("without a passing check", () => {
    const force = (override: unknown, from: Session = lead, id = "1") => router.call(from, "decide_change", { id, verdict: "accept", override });
    const fail = async (failure: "check" | "check-not-run" | "check-timeout") => {
      await send({ check: "npm test" });
      end(0, { ...changed, failure });
    };

    it.each(["check", "check-not-run", "check-timeout"] as const)("after %s brings the change in only with a reason, and keeps that reason", async (failure) => {
      await fail(failure);
      const refused = await Promise.all([decide("accept"), decide("accept", "I looked at it"), force("  "), force(true)]);
      expect(refused.map(({ error }) => error)).toEqual([true, true, true, true]);
      expect(settle).not.toHaveBeenCalled();
      const note = `Accepted by claude-desktop without a passing check (${failure}). Reason: Java is missing here, CI is green`;
      expect(await force(" Java is missing here, CI is green ")).toEqual({ error: false, text: `The change is now in the project.\n${note}` });
      router = open(JSON.parse(JSON.stringify(router.saved())));
      expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure, decision: "accept", place: "", override: "Java is missing here, CI is green" });
      expect(await read()).toContain(note);
      expect(router.past().decisions).toMatchObject([{ verdict: "accept", override: "Java is missing here, CI is green" }]);
      const kept = parseHistory(JSON.parse(JSON.stringify(router.past())), now).decisions;
      expect(kept).toMatchObject([{ source: "codex", acceptedBy: "claude-desktop" }]);
    });

    it("refuses a reason that is too long with its length instead of recording a part of it", async () => {
      await fail("check");
      expect(await force("a".repeat(OVERRIDE_LIMIT + 1))).toMatchObject({ error: true, text: expect.stringContaining("The override has 2001 characters, at most 2000 are allowed.") });
      expect(settle).not.toHaveBeenCalled();
      expect((await force("a".repeat(OVERRIDE_LIMIT))).error).toBe(false);
    });

    it("records no reason when the check passed or the change did not fit", async () => {
      await work();
      await force("not needed");
      expect(router.past().decisions).toEqual([{ at: now, source: "codex", pool: "code", verdict: "accept" }]);
      settle.mockRejectedValueOnce(new Error("patch does not apply"));
      await send({ check: "npm test" });
      end(1, { ...changed, failure: "check" });
      expect(await force("the test is wrong", lead, "2")).toMatchObject({ error: true, text: expect.stringContaining("patch does not apply") });
      expect(router.snapshot()[1]).toMatchObject({ decision: "wait", ...changed });
      expect(router.snapshot()[1]).not.toHaveProperty("override");
      expect(router.past().decisions).toHaveLength(1);
    });

    describe("of the files that are there now", () => {
      const sealed = { ...changed, seal: "tree" };
      const stale = "the files changed after they were judged or after the check passed";

      beforeEach(async () => {
        settle.mockImplementation((_cwd, _place, _verdict, seal) =>
          seal === undefined ? Promise.resolve("It is in.") : Promise.reject(new StaleChange(stale)));
        await send({ check: "npm test" });
        end(0, sealed);
        router = open(JSON.parse(JSON.stringify(router.saved())));
      });

      it("refuses the change, also after a restart, and takes it only with a reason, which it keeps", async () => {
        expect(await decide("accept")).toEqual({
          error: true,
          text: `The change was not accepted: ${stale}. To accept it anyway, use verdict accept with override and your reason.\nIt is still in C:/runs/a`,
        });
        expect(settle).toHaveBeenLastCalledWith(FOLDER, "C:/runs/a", "accept", "tree");
        router = open(JSON.parse(JSON.stringify(router.saved())));
        expect(router.snapshot()[0]).toMatchObject({ state: "done", failure: null, decision: "wait", isStale: true, ...changed });
        expect(await read()).toContain("accept needs override with your reason, which Whipster records: The files changed after the check passed");
        expect(await force("I read the late files")).toEqual({
          error: false,
          text: "It is in.\nAccepted by claude-desktop without a passing check (the files changed after it passed). Reason: I read the late files",
        });
        expect(router.snapshot()[0]).toMatchObject({ decision: "accept", override: "I read the late files" });
      });

      it("lets them be rejected, or sent back and checked again", async () => {
        await decide("accept");
        await decide("redo", "Stop the server");
        expect(router.snapshot()[0]).toMatchObject({ state: "working", seal: undefined, isStale: undefined });
        end(1, sealed);
        expect((await decide("reject")).error).toBe(false);
        expect(settle).toHaveBeenLastCalledWith(FOLDER, "C:/runs/a", "reject", undefined);
      });
    });

    it.each(["no-report", "restart"])("does not take a reason after %s", async (failure) => {
      await send({ check: "npm test" });
      launch.mock.calls[0]?.[2](changed.place);
      if (failure === "restart") {
        router = open(router.saved());
      } else {
        end(0, { ...changed, failure: "no-report", stopReason: "no-report" });
      }
      expect((await force("looks fine")).error).toBe(true);
      expect(router.snapshot()[0]).toMatchObject({ failure, decision: "wait" });
      expect(settle).not.toHaveBeenCalled();
    });

    it("is not open to other sessions, nor to the lead when the user decides", async () => {
      await fail("check");
      expect((await force("mine", worker)).error).toBe(true);
      expect((await force("mine", { ...lead, id: "background:1", source: "codex" })).error).toBe(true);
      routing = flow({ decider: "user" });
      expect((await force("please")).text).toContain("The user decides");
      expect(settle).not.toHaveBeenCalled();
      await router.decideByUser("1", "accept", "The test is flaky");
      expect(settle).toHaveBeenCalledTimes(1);
      expect(router.snapshot()[0]).toMatchObject({ decision: "accept", earlier: expect.stringContaining("Accepted by the user without a passing check (check). Reason: The test is flaky") });
    });

    it("is named as a way out when the change was sent back too often", async () => {
      await work();
      await decide("redo", "Add prices");
      end(1, changed);
      await decide("redo", "Again");
      end(2, { ...changed, failure: "check" });
      expect((await decide("redo", "Once more")).text).toContain("Accept it with override and your reason");
    });
  });

  it("tells the lead that the final report is missing, keeps the change readable and lets them send it back", async () => {
    await send({ check: "npm test" });
    end(0, { ...changed, failure: "no-report", stopReason: "no-report", report: "" });
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "no-report", decision: "wait", ...changed });
    const text = await read();
    expect(text).toContain("The agent ended without a final report and without a passing check.");
    expect(text).toContain("separate worktree: C:/runs/a");
    expect(text).not.toContain("check has not passed");
    expect(await decide("accept")).toMatchObject({ error: true, text: expect.stringMatching(/without a final report.+verdict redo and notes.+verdict reject.+C:\/runs\/a$/u) });
    expect((await decide("redo", "Write the report")).error).toBe(false);
    expect(launch.mock.calls[1]?.[0]).toMatchObject({ ...changed, notes: "Write the report" });
    expect(router.snapshot()[0]).toMatchObject({ state: "working", failure: null, stopReason: null });
    expect(router.past().runs).toMatchObject([{ failure: "no-report" }]);
    end(1, { ...changed, report: "Prices added" });
    expect(await read()).not.toContain("no-report");
  });

  it("allows acceptance after the correction passes the failed check", async () => {
    await send({ check: "npm test" });
    end(0, { ...changed, failure: "check" });
    await decide("redo", "Fix prices");
    expect(launch.mock.calls[1]?.[0]).toMatchObject({ ...changed, check: "npm test", notes: "Fix prices" });
    end(1, changed);
    await decide("accept");
    expect(router.snapshot()[0]).toMatchObject({ decision: "accept", failure: null });
  });

  it("keeps a failed check with the user until they reject it or request a correction", async () => {
    routing = flow({ decider: "user" });
    await send({ check: "npm test" });
    end(0, { ...changed, failure: "check" });
    expect(await decide("reject")).toMatchObject({ error: true, text: expect.stringContaining("The user decides") });
    await router.decideByUser("1", "accept");
    expect(router.snapshot()[0]).toMatchObject({ decision: "wait", earlier: expect.stringContaining("check has not passed") });
    await router.decideByUser("1", "reject");
    router = open(router.saved());
    expect(router.snapshot()[0]).toMatchObject({ decision: "reject", place: "" });
  });

  it("offers no decision when the worktree disappeared before the restart or failed check", async () => {
    realPath.mockImplementation((path) => path.endsWith("/gone") ? null : path);
    await send({ check: "npm test" });
    end(0, { failure: "check", place: "C:/runs/gone" });
    await send({ check: "npm test" });
    launch.mock.calls[1]?.[2]("C:/runs/gone");
    router = open(router.saved());
    expect(router.snapshot().map(({ decision, place }) => [decision, place])).toEqual([[null, ""], [null, ""]]);
  });

  it("withdraws the decision if the worktree disappears before the lead reads the report", async () => {
    await work();
    realPath.mockReturnValue(null);
    expect(await read()).not.toContain("decide_change");
    expect(router.snapshot()[0]).toMatchObject({ decision: null, place: "" });
  });

  it("refuses a correction when the worktree disappears after the report", async () => {
    await work();
    expect(await read()).toContain("decide_change");
    realPath.mockReturnValue(null);
    expect(await decide("redo", "Fix prices")).toMatchObject({ error: true, text: expect.stringContaining("no longer available") });
    expect(router.snapshot()[0]).toMatchObject({ decision: null, place: "" });
  });

  it("belongs to the lead by default", async () => {
    await work();
    expect(await read()).toContain("You decide about this change");
    expect((await decide("maybe")).text).toContain("accept, redo, reject");
    expect((await router.call(worker, "decide_change", { id: "1", verdict: "accept" })).error).toBe(true);
    expect((await decide("accept")).text).toContain("now in the project");
    expect(settle).toHaveBeenCalledWith(FOLDER, "C:/runs/a", "accept", undefined);
    expect(router.snapshot()[0]).toMatchObject({ decision: "accept", place: "" });
    expect((await decide("accept")).text).toContain("No change of yours");
    expect(router.past().decisions).toMatchObject([{ source: "codex", pool: "code", verdict: "accept" }]);
  });

  it("is not needed without a check or without changes", async () => {
    await send();
    end(0, changed);
    expect(router.snapshot()[0]?.decision).toBeNull();
    await send({ check: "npm test" });
    end(1);
    expect(router.snapshot()[1]?.decision).toBeNull();
  });

  it("keeps the change when it does not fit", async () => {
    settle.mockRejectedValueOnce(new Error("patch does not apply"));
    await work();
    expect(await decide("accept")).toMatchObject({ error: true, text: expect.stringContaining("patch does not apply\nIt is still in C:/runs/a") });
    expect(router.snapshot()[0]).toMatchObject({ decision: "wait", place: "C:/runs/a" });
    const both = await Promise.all([decide("accept"), decide("reject")]);
    expect(both.map(({ error }) => error)).toEqual([false, true]);
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("can send the change back twice, with notes", async () => {
    await work();
    expect((await decide("redo")).text).toContain("Give notes");
    await decide("redo", "Add prices");
    expect(launch.mock.calls[1]?.[0]).toMatchObject({ client: "codex", place: "C:/runs/a", notes: "Add prices" });
    end(1, changed);
    await decide("redo", "Again");
    end(2, changed);
    expect((await decide("redo", "Once more")).text).toContain("already been sent back 2 times");
    expect(router.snapshot()[0]?.decision).toBe("wait");
  });

  it("hands over notes of the full length and refuses longer ones with their length instead of cutting them", async () => {
    await work();
    const notes = `${"a".repeat(TEXT_LIMIT - 4)} end`;
    expect(await decide("redo", `${notes}s`)).toEqual({
      error: true, text: "The notes have 6001 characters, at most 6000 are allowed. Nothing was decided. Shorten the text and decide again.",
    });
    expect(router.snapshot()[0]).toMatchObject({ decision: "wait", rounds: 0 });
    expect((await decide("redo", ` ${notes} `)).error).toBe(false);
    expect(launch.mock.calls.slice(1).map(([job]) => [job.notes, briefOf(job).includes(notes)])).toEqual([[notes, true]]);
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(router.snapshot()[0]?.notes).toBe(notes);
  });

  it("refuses too long notes and reasons of the user as well, and keeps the change waiting", async () => {
    routing = flow({ decider: "user" });
    await send({ check: "npm test" });
    end(0, { ...changed, failure: "check" });
    await expect(router.decideByUser("1", "redo", "a".repeat(TEXT_LIMIT + 1))).rejects.toThrow("The notes have 6001 characters, at most 6000 are allowed.");
    await expect(router.decideByUser("1", "accept", "a".repeat(OVERRIDE_LIMIT + 1))).rejects.toThrow("The override has 2001 characters, at most 2000 are allowed.");
    expect(router.snapshot()[0]).toMatchObject({ decision: "wait", rounds: 0 });
    expect([settle.mock.calls.length, launch.mock.calls.length]).toEqual([0, 1]);
    await router.decideByUser("1", "redo", "a".repeat(TEXT_LIMIT));
    expect(launch.mock.calls[1]?.[0].notes).toHaveLength(TEXT_LIMIT);
  });

  it("keeps the notes and the earlier work when someone else takes the correction over", async () => {
    await work();
    await decide("redo", "Add prices");
    end(1, { failure: "limit", place: "" });
    expect(launch.mock.calls[2]?.[0]).toMatchObject({ client: "grok", place: "C:/runs/a", notes: "Add prices" });
  });

  it("keeps waiting when nobody can correct it", async () => {
    await work();
    limits = { codex: 1, grok: 1 };
    expect(await decide("redo", "Add prices")).toMatchObject({ error: true, text: expect.stringContaining("Nobody can correct this change now") });
    expect(router.snapshot()[0]).toMatchObject({ state: "done", decision: "wait", place: "C:/runs/a" });
  });

  it("stays with its pool when another one takes over the name", async () => {
    const pools = [{ id: "a", name: "code", providers: ["codex"], ask: false, background: true, decider: "user" }];
    routing = parseRouting({ active: "f", flows: [{ id: "f", main: "claude-desktop", pools }] });
    await work();
    const renamed = [{ ...pools[0], name: "old" }, { id: "b", name: "code", providers: ["grok"] }];
    routing = parseRouting({ active: "f", flows: [{ id: "f", main: "claude-desktop", pools: renamed }] });
    expect((await decide("accept")).text).toContain("The user decides");
  });

  it("stays with the flow it was sent under", async () => {
    await work();
    const other = { id: "g", main: "claude-desktop", pools: [{ name: "code", providers: ["grok"] }] };
    routing = { ...parseRouting({ active: "g", flows: [other] }), flows: [...flow({ decider: "user" }).flows, ...parseRouting({ flows: [other] }).flows] };
    expect((await decide("accept")).text).toContain("The user decides");
    routing = parseRouting({ active: "g", flows: [other] });
    expect((await decide("accept")).text).toContain("The user decides");
    expect(settle).not.toHaveBeenCalled();
  });

  it("can still be made by the sender when another agent leads now", async () => {
    await work();
    const [mine] = flow().flows;
    const other = parseRouting({ active: "g", flows: [{ id: "g", main: "grok", pools: [{ name: "code", providers: ["codex"], background: true }] }] });
    routing = { ...other, flows: [...other.flows, ...(mine === undefined ? [] : [mine])] };
    expect(await read()).toContain("You decide about this change");
    expect((await send()).text).toContain("Only the lead");
    expect((await decide("accept")).error).toBe(false);
  });

  it("can belong to the user", async () => {
    routing = flow({ decider: "user" });
    await work();
    expect(await read()).toContain("The user decides about this change");
    expect((await decide("accept")).text).toContain("The user decides");
    await router.decideByUser("1", "nonsense");
    await router.decideByUser("1", "redo", " ");
    expect(launch).toHaveBeenCalledTimes(1);
    await router.decideByUser("1", "redo", "Add prices");
    expect(launch.mock.calls[1]?.[0]).toMatchObject({ notes: "Add prices" });
    end(1, changed);
    await router.decideByUser("1", "reject");
    expect(settle).toHaveBeenCalledWith(FOLDER, "C:/runs/a", "reject", undefined);
    await router.decideByUser("1", "accept");
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("is skipped when the user decides about an older state of the list", async () => {
    const seen = { round: 0, forUser: false };
    await work();
    await decide("redo", "Add prices");
    end(1, changed);
    await router.decideByUser("1", "reject", "", seen);
    routing = flow({ decider: "user" });
    await router.decideByUser("1", "reject", "", { ...seen, round: 1 });
    expect(settle).not.toHaveBeenCalled();
    expect(router.snapshot()[0]).toMatchObject({ decision: "wait", rounds: 1, place: "C:/runs/a" });
    routing = flow();
    await router.decideByUser("1", "reject", "", { ...seen, round: 1 });
    expect(router.snapshot()[0]).toMatchObject({ decision: "reject", place: "" });
  });

  it("stays as the lead made it when the user rejects an older list", async () => {
    await work();
    await decide("accept");
    await router.decideByUser("1", "reject", "", { round: 0, forUser: false });
    expect(settle.mock.calls).toEqual([[FOLDER, "C:/runs/a", "accept", undefined]]);
    expect(router.snapshot()[0]).toMatchObject({ decision: "accept" });
  });

  describe("made by another agent", () => {
    beforeEach(() => {
      routing = flow({ decider: "grok" });
    });

    it("is carried out before the report arrives", async () => {
      await work();
      expect(launch.mock.calls[1]?.[0]).toMatchObject({ client: "grok", place: "C:/runs/a", judges: true, check: "" });
      const report = router.call(lead, "wait_for_result", { id: "1" });
      await router.decideByUser("1", "reject");
      end(1, { report: "Looks right.\nVERDICT: accept" });
      const { text } = await report;
      expect(text).toContain("grok on the change: Looks right.");
      expect(text).toContain("now in the project");
      expect(settle.mock.calls).toEqual([[FOLDER, "C:/runs/a", "accept", undefined]]);
      expect(router.snapshot()[0]).toMatchObject({ state: "done", decision: "accept" });
    });

    it("is about the content that passed the check", async () => {
      await send({ check: "npm test" });
      end(0, { ...changed, seal: "tree" });
      expect(launch.mock.calls[1]?.[0]).toMatchObject({ judges: true, seal: "tree" });
    });

    it("can send the change back", async () => {
      await work();
      end(1, { report: "VERDICT: redo, prices are missing" });
      await vi.waitFor(() => expect(launch).toHaveBeenCalledTimes(3));
      expect(launch.mock.calls[2]?.[0]).toMatchObject({ client: "codex", judges: false, notes: expect.stringContaining("prices are missing") });
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(router.snapshot()[0]).toMatchObject({ state: "working", decision: null, rounds: 1 });
      end(2, changed);
      expect(launch.mock.calls[3]?.[0]).toMatchObject({ client: "grok", judges: true });
    });

    it("passes on the longest allowed notes whole and leaves the change to the lead when they are longer", async () => {
      const notesOf = (length: number) => `${"a".repeat(3500)} the middle `.padEnd(length - 14, "b").concat("\nVERDICT: redo");
      await work();
      end(1, { report: notesOf(TEXT_LIMIT) });
      await vi.waitFor(() => expect(launch).toHaveBeenCalledTimes(3));
      expect(launch.mock.calls[2]?.[0].notes).toBe(notesOf(TEXT_LIMIT));
      end(2, changed);
      end(3, { report: notesOf(TEXT_LIMIT + 1) });
      await vi.waitFor(() => expect(router.snapshot()[0]).toMatchObject({ state: "done", decision: "wait", rounds: 1, place: "C:/runs/a" }));
      expect(launch).toHaveBeenCalledTimes(4);
      const report = await read();
      expect(report).toContain("You decide about this change");
      expect(report).toContain(`${notesOf(TEXT_LIMIT + 1)}\nThe change was not sent back: these notes have 6001 characters, at most 6000 are allowed.`);
      expect((await decide("accept")).error).toBe(false);
    });

    it("cannot be stopped while it is being brought in", async () => {
      const { promise, resolve } = Promise.withResolvers<string>();
      settle.mockReturnValueOnce(promise);
      await work();
      end(1, { report: "VERDICT: accept", seal: "tree" });
      router.cancel("1");
      expect(router.snapshot()[0]?.state).toBe("working");
      resolve("It is in.");
      await vi.waitFor(() => expect(router.snapshot()[0]).toMatchObject({ state: "done", decision: "accept", failure: null }));
      expect(settle).toHaveBeenCalledWith(FOLDER, "C:/runs/a", "accept", "tree");
    });

    it("falls back to the lead without a clear verdict", async () => {
      await work();
      end(1, { failure: "limit", report: "VERDICT: accept" });
      await vi.waitFor(() => expect(router.snapshot()[0]).toMatchObject({ state: "done", decision: "wait" }));
      expect(await read()).toContain("You decide about this change");
      expect(settle).not.toHaveBeenCalled();
    });

    it("keeps the judge busy and frees the author", async () => {
      routing = flow({ decider: "grok", pick: "order" });
      await work();
      await send();
      await send();
      expect(clients()).toEqual(["codex", "grok", "codex"]);
      expect(router.snapshot()[2]?.state).toBe("queued");
    });

    it.each([
      ["the user stops the task", () => router.cancel("1")],
      ["the lead is gone", () => leave()],
    ])("stops when %s, and the change that passed its check waits with its report", async (_name, stop) => {
      const stopped = vi.fn<() => void>();
      launch.mockReturnValue(stopped);
      await work();
      stop();
      expect(stopped).toHaveBeenCalledTimes(1);
      end(1, { report: "VERDICT: accept" });
      expect(settle).not.toHaveBeenCalled();
      const waiting = { state: "done", failure: null, result: "done", decision: "wait", ...changed };
      expect(router.snapshot()[0]).toMatchObject(waiting);
      router = open(JSON.parse(JSON.stringify(router.saved())));
      expect(router.snapshot()[0]).toMatchObject(waiting);
      expect((await decide("accept")).error).toBe(false);
    });
  });

  describe("of a task that ends by something else than the check", () => {
    const force = () => router.call(lead, "decide_change", { id: "1", verdict: "accept", override: "It passed before" });
    const reload = () => {
      router = open(JSON.parse(JSON.stringify(router.saved())));
    };
    const sendBack = async (extra: object = {}) => {
      await send({ check: "npm test", to: "codex", ...extra });
      end(0, { ...changed, report: "Prices added" });
      await decide("redo", "Add taxes");
    };
    const expectUndecided = async (failure: string) => {
      const waiting = { state: "failed", failure, decision: "wait", ...changed, result: expect.stringContaining("Prices added") };
      expect(router.snapshot()[0]).toMatchObject(waiting);
      reload();
      expect(router.snapshot()[0]).toMatchObject(waiting);
      expect(await read()).toContain("accept is unavailable: The check has not passed");
      expect((await decide("accept")).error).toBe(true);
      expect((await force()).error).toBe(true);
      expect(settle).not.toHaveBeenCalled();
      expect((await decide("reject")).error).toBe(false);
    };

    it.each(["timeout", "agent", "limit", "setup"] as const)("waits when a correction ends by %s, with the last report, and the old pass does not count", async (failure) => {
      await sendBack();
      end(1, { failure, report: "It broke off", place: "" });
      expect(router.snapshot()[0]?.result).toBe("It broke off\nPrices added");
      await expectUndecided(failure);
    });

    it("can be sent back again after a timeout", async () => {
      await sendBack();
      end(1, { ...changed, failure: "timeout" });
      expect((await decide("redo", "Only taxes")).error).toBe(false);
      expect(launch.mock.calls[2]?.[0]).toMatchObject({ ...changed, notes: "Only taxes" });
      end(2, changed);
      expect((await decide("accept")).error).toBe(false);
    });

    it.each([
      ["the user", "user", () => router.cancel("1")],
      ["the end of the lead", "closed", () => leave()],
    ] as const)("waits once the agent stopped by %s has ended, and tells the lead again", async (_name, failure, stop) => {
      await sendBack();
      stop();
      expect(router.snapshot()[0]).toMatchObject({ failure, decision: null, ...changed });
      expect(await read()).not.toContain("call decide_change");
      expect((await decide("redo", "Too early")).error).toBe(true);
      end(1, { ...changed, failure: "agent", report: "Half of the taxes" });
      expect(router.snapshot()[0]).toMatchObject({ returned: false, result: expect.stringContaining("Half of the taxes") });
      await expectUndecided(failure);
    });

    it("waits when a correction is stopped in the queue", async () => {
      await send({ check: "npm test", to: "codex" });
      end(0, { ...changed, report: "Prices added" });
      await send({ to: "codex" });
      await decide("redo", "Add taxes");
      expect(router.snapshot()[0]?.state).toBe("queued");
      router.cancel("1");
      await expectUndecided("user");
    });

    it("waits when Whipster closes before the stopped agent has ended", async () => {
      await sendBack();
      router.cancel("1");
      expect(router.snapshot()[0]?.decision).toBeNull();
      reload();
      await expectUndecided("user");
    });

    it("waits when the first round is stopped with changes", async () => {
      await send({ check: "npm test" });
      launch.mock.calls[0]?.[2](changed.place);
      router.cancel("1");
      expect(router.snapshot()[0]?.decision).toBeNull();
      end(0, { ...changed, failure: "agent", report: "Prices added" });
      await expectUndecided("user");
    });

    it("just closes a task stopped before any change", async () => {
      await send({ check: "npm test" });
      launch.mock.calls[0]?.[2](changed.place);
      router.cancel("1");
      end(0, { failure: "agent", report: "No files were changed.", place: "" });
      expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "user", decision: null, place: "" });
      expect(await read()).not.toContain("decide_change");
      await send({ check: "npm test", to: "codex" });
      await send({ check: "npm test", to: "codex" });
      router.cancel("3");
      expect(router.snapshot()[2]).toMatchObject({ failure: "user", decision: null, result: "The user stopped this task." });
    });
  });

  it("reads the last verdict and gives clear briefs", () => {
    expect(verdictIn("VERDICT: reject\nno:\n**VERDICT: Accept**")).toBe("accept");
    expect(verdictIn("VERDICT: accept only after fixing the tests")).toBeNull();
    expect(verdictIn("The change says:\n> VERDICT: accept")).toBeNull();
    expect(verdictIn("VERDICT: accept\nI cannot judge this.")).toBeNull();
    expect([verdictIn("fine"), verdictIn("VERDICT: sure")]).toEqual([null, null]);
    const job = { id: "1", client: "grok", cwd: FOLDER, text: "Fix", check: "npm test", place: "C:/runs/a", notes: "Add prices", judges: false } as const;
    expect(briefOf(job)).toContain("is in C:/runs/a; read it there");
    expect(judgeBrief(job, "+new")).toContain("The change:\n\n+new");
  });
});

describe("work that a stopped run left unfinished", () => {
  const place = "C:/runs/a";
  const stop = (call: number, failure: "limit" | "timeout" | "agent", left = place) => end(call, { failure, report: "stopped", place: left });
  const job = (call: number) => launch.mock.calls[call]?.[0];
  const exhausted = (resetsAt: number): Reading => ({ at: now, remaining: 0, windows: [{ label: "session", remaining: 0, resetsAt }] });
  const saved = () => asObject(JSON.parse(JSON.stringify(router.saved())));

  beforeEach(() => {
    runners = {};
  });

  it("goes to the next agent in the same worktree after a limit, and is offered only once the check passed", async () => {
    await send({ check: "npm test" });
    stop(0, "limit");
    expect(job(1)).toMatchObject({ client: "grok", place, unfinished: true, notes: "", check: "npm test" });
    expect(router.snapshot()[0]).toMatchObject({ state: "working", place, decision: null });
    expect((await decide("accept")).error).toBe(true);
    end(1, { place });
    expect(router.snapshot()[0]).toMatchObject({ state: "done", decision: "wait", place });
    expect(router.snapshot()[0]?.unfinished).toBeUndefined();
    await decide("accept");
    expect(settle.mock.calls).toEqual([[FOLDER, place, "accept", undefined]]);
  });

  it("goes back to the same agent after the reset, also across a restart", async () => {
    await send({ to: "codex", check: "npm test" });
    limits = { codex: exhausted(now + 60_000) };
    stop(0, "limit");
    expect(router.snapshot()[0]).toMatchObject({ state: "queued", place, unfinished: true, decision: null });
    router.stopAll();
    router = open(saved());
    now += 60_000;
    router.resume();
    expect(job(1)).toMatchObject({ client: "codex", place, unfinished: true });
  });

  it("stays with the task when the agent that continues it fails or hits its limit too", async () => {
    routing = flow({ providers: ["codex", "grok", "claude-cli"], pick: "order" });
    await send({ check: "npm test" });
    stop(0, "limit");
    stop(1, "agent");
    expect(job(2)).toMatchObject({ client: "claude", place, unfinished: true });
    stop(2, "limit");
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "limit", decision: "wait", place });
    expect((await decide("accept")).error).toBe(true);
  });

  it("keeps the notes of a correction that hit a limit", async () => {
    await send({ check: "npm test" });
    end(0, { place });
    await decide("redo", "Add prices");
    expect(job(1)).not.toHaveProperty("unfinished");
    stop(1, "limit");
    expect(job(2)).toMatchObject({ client: "grok", place, unfinished: true, notes: "Add prices" });
  });

  it.each(["", "Add prices"])("starts clean without an error when the worktree is gone, with notes '%s'", async (notes) => {
    await send({ check: "npm test" });
    if (notes !== "") {
      end(0, { place });
      await decide("redo", notes);
    }
    realPath.mockImplementation((path) => (path === place ? null : path));
    stop(launch.mock.calls.length - 1, "limit");
    const last = launch.mock.calls.length - 1;
    expect(job(last)).toMatchObject({ client: "grok", notes });
    expect(job(last)).not.toHaveProperty("unfinished");
    launch.mock.calls[last]?.[2]("C:/runs/b");
    end(last, { place: "C:/runs/b" });
    expect(router.snapshot()[0]).toMatchObject({ state: "done", failure: null, decision: "wait", place: "C:/runs/b" });
  });

  it("is forgotten once the next run had to start in a new worktree", async () => {
    routing = flow({ providers: ["codex", "grok", "claude-cli"], pick: "order" });
    await send({ check: "npm test" });
    stop(0, "limit");
    launch.mock.calls[1]?.[2]("C:/runs/b");
    expect(router.snapshot()[0]?.unfinished).toBeUndefined();
    stop(1, "agent", "C:/runs/b");
    expect(job(2)).toMatchObject({ client: "claude", place: "" });
  });

  it("is not continued after a failure that is not a limit", async () => {
    await send({ check: "npm test" });
    stop(0, "agent");
    expect(job(1)).toMatchObject({ client: "grok", place: "" });
    expect(job(1)).not.toHaveProperty("unfinished");
  });

  it.each([
    ["stopped", { codex: OWN }],
    ["comes next", { grok: OWN }],
  ])("is not handed over when the agent with its own command %s", async (_name, own) => {
    runners = own;
    await send({ check: "npm test" });
    stop(0, "limit");
    expect(job(1)).toMatchObject({ client: "grok", place: "" });
    expect(job(1)).not.toHaveProperty("unfinished");
    expect(router.snapshot()[0]).toMatchObject({ place: "", earlier: expect.stringContaining(`Its changes are in ${place}`) });
  });

  it("can be sent back after a timeout and continues there, but never accepted before the check passes", async () => {
    await send({ check: "npm test" });
    stop(0, "timeout");
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "timeout", decision: "wait", place });
    expect(await read()).toContain("accept is unavailable: The check has not passed");
    const forced = await router.call(lead, "decide_change", { id: "1", verdict: "accept", override: "looks fine" });
    expect([forced.error, (await decide("accept")).error]).toEqual([true, true]);
    expect(settle).not.toHaveBeenCalled();
    expect((await decide("redo", "Finish it")).error).toBe(false);
    expect(job(1)).toMatchObject({ client: "codex", place, unfinished: true, notes: "Finish it" });
    end(1, { place });
    expect((await decide("accept")).error).toBe(false);
  });

  describe("in a pool that mixes an ordinary agent and one with its own command", () => {
    const own = "C:/own/b";
    const restart = () => {
      router.stopAll();
      router = open(saved());
    };
    const toOwn = () => {
      routing = flow({ providers: ["grok"] });
    };
    const expectClean = (call: number) => {
      expect(job(call)).toMatchObject({ client: "grok", place: "", notes: "Finish it" });
      expect(job(call)).not.toHaveProperty("unfinished");
      expect(briefOf(job(call)!, false, true)).not.toContain(place);
    };

    beforeEach(() => {
      runners = { grok: OWN };
      routing = flow({ pick: "order" });
    });

    it("starts clean when the one with its own command takes a correction after a timeout, and the report names the old worktree", async () => {
      await send({ check: "npm test" });
      stop(0, "timeout");
      toOwn();
      await decide("redo", "Finish it");
      expectClean(1);
      expect(router.snapshot()[0]).toMatchObject({ place: "", earlier: expect.stringContaining(place) });
      end(1, { place: own });
      const text = await read();
      expect(text).toContain(`separate worktree: ${own}`);
      expect(text).toContain(`Earlier work stays in ${place}`);
    });

    it("goes on in the same worktree when the ordinary agent takes the correction after a timeout", async () => {
      await send({ check: "npm test" });
      stop(0, "timeout");
      await decide("redo", "Finish it");
      expect(job(1)).toMatchObject({ client: "codex", place, unfinished: true, notes: "Finish it" });
    });

    it("keeps an ordinary correction after a failed check as it was", async () => {
      await send({ check: "npm test" });
      end(0, { failure: "check", place });
      toOwn();
      await decide("redo", "Finish it");
      expect(job(1)).toMatchObject({ client: "grok", place, notes: "Finish it" });
      expect(job(1)).not.toHaveProperty("unfinished");
      expect(briefOf(job(1)!, false, true)).toContain(`is in ${place}; read it there and start from it`);
      expect(router.snapshot()[0]?.earlier).not.toContain("Earlier work stays");
    });

    it("starts clean when a correction hits a limit and moves to the one with its own command", async () => {
      await send({ check: "npm test" });
      end(0, { failure: "check", place });
      await decide("redo", "Finish it");
      stop(1, "limit");
      expectClean(2);
      expect(router.snapshot()[0]?.earlier.split(place)).toHaveLength(2);
    });

    it("gives the attempt that was sent back, not the stopped one, to the next agent after a limit of the one with its own command", async () => {
      runners = { codex: OWN };
      await send({ check: "npm test" });
      end(0, { failure: "check", place });
      await decide("redo", "Finish it");
      stop(1, "limit", own);
      expect(job(2)).toMatchObject({ client: "grok", place, notes: "Finish it" });
      expect(job(2)).not.toHaveProperty("unfinished");
      expect(router.snapshot()[0]?.earlier).toContain(`Its changes are in ${own}`);
    });

    it("starts clean when a run cut off by a restart is sent back to the one with its own command", async () => {
      await send({ check: "npm test" });
      launch.mock.calls[0]?.[2](place);
      restart();
      expect(router.snapshot()[0]).toMatchObject({ failure: "restart", decision: "wait", place });
      toOwn();
      await decide("redo", "Finish it");
      expectClean(1);
      expect(router.snapshot()[0]?.earlier).toContain(`Earlier work stays in ${place}`);
    });

    it("is marked for the ordinary agent when a run cut off by a restart is sent back", async () => {
      await send({ check: "npm test" });
      launch.mock.calls[0]?.[2](place);
      restart();
      await decide("redo", "Finish it");
      expect(job(1)).toMatchObject({ client: "codex", place, unfinished: true });
    });

    it("is not assumed after a restart that only cut off the decision", async () => {
      routing = flow({ pick: "order", decider: "grok" });
      await send({ check: "npm test" });
      end(0, { place });
      expect(job(1)).toMatchObject({ judges: true });
      restart();
      toOwn();
      await decide("redo", "Finish it");
      expect(job(2)).toMatchObject({ client: "grok", place, notes: "Finish it", judges: false });
    });

    it("stays named when the task is cancelled after the hand-over", async () => {
      await send({ check: "npm test" });
      stop(0, "timeout");
      toOwn();
      await decide("redo", "Finish it");
      router.cancel("1");
      stop(1, "agent", "");
      expect(router.snapshot()[0]).toMatchObject({ failure: "user", decision: null, place: "" });
      expect(await read()).toContain(`Earlier work stays in ${place}`);
    });
  });

  it.each([
    ["cancelled", () => router.cancel("1")],
    ["cut off by a restart", () => {
      router.stopAll();
      router = open(saved());
    }],
  ])("stays named when the correction had to start in a new worktree and was then %s", async (_name, interrupt) => {
    await send({ check: "npm test" });
    stop(0, "timeout");
    await decide("redo", "Finish it");
    launch.mock.calls[1]?.[2]("C:/runs/b");
    interrupt();
    const text = await read();
    expect(text).toContain("separate worktree: C:/runs/b");
    expect(text).toContain(`Earlier work stays in ${place}`);
  });

  it("is cleaned up by a rejection after a timeout", async () => {
    await send({ check: "npm test" });
    stop(0, "timeout");
    await decide("reject");
    expect(settle.mock.calls).toEqual([[FOLDER, place, "reject", undefined]]);
    expect(router.snapshot()[0]).toMatchObject({ decision: "reject", place: "" });
  });

  it("offers the change after a timeout of an agent with its own command, which gets the old folder only to read", async () => {
    runners = { codex: OWN };
    await send({ check: "npm test" });
    stop(0, "timeout");
    expect(await read()).toContain("decide_change");
    expect(router.snapshot()[0]).toMatchObject({ failure: "timeout", decision: "wait", place });
    await decide("redo", "Finish it");
    expect(job(1)).toMatchObject({ place });
    expect(job(1)).not.toHaveProperty("unfinished");
  });

  it("offers the change of a cancelled task, and the report still names its worktree", async () => {
    await send({ to: "codex", check: "npm test" });
    limits = { codex: exhausted(now + 60_000) };
    stop(0, "limit");
    router.cancel("1");
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "user", decision: "wait" });
    const text = await read();
    expect(text).toContain(`separate worktree: ${place}`);
    expect(text).toContain("decide_change");
    now += 60_000;
    router.dispatch();
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("starts clean from a state file without the mark, as the previous version writes it", async () => {
    await send({ to: "codex", check: "npm test" });
    limits = { codex: exhausted(now + 60_000) };
    stop(0, "limit");
    router.stopAll();
    const { tasks, ...rest } = saved();
    const [task] = Array.isArray(tasks) ? tasks : [];
    const { unfinished, ...older } = asObject(task);
    expect(unfinished).toBe(true);
    router = open({ ...rest, tasks: [older] });
    now += 60_000;
    router.resume();
    expect(job(1)).toMatchObject({ client: "codex", notes: "" });
    expect(job(1)).not.toHaveProperty("unfinished");
  });

  it("is named in the brief only to the agent that starts in its worktree", () => {
    const given = { id: "1", client: "codex", cwd: FOLDER, text: "Fix", check: "npm test", place, notes: "", judges: false } as const;
    const text = briefOf({ ...given, unfinished: true }, true);
    expect(text).toMatch(/work in this folder is unfinished\. An earlier run .+Review it/u);
    expect(briefOf(given, true)).not.toContain("unfinished");
    expect(briefOf({ ...given, unfinished: true }, false, true)).toBe(briefOf(given, false, true));
    expect(briefOf({ ...given, place: "", notes: "Add prices" })).toContain("An earlier attempt is no longer available. It was sent back with these notes:\nAdd prices");
  });
});

describe("a planned restart", () => {
  const place = "C:/runs/a";
  const job = (call: number) => launch.mock.calls[call]?.[0];
  const task = (id = "1") => router.snapshot().find((item) => item.id === id);
  const states = () => router.snapshot().map(({ state }) => state);
  const failures = () => router.snapshot().map(({ failure }) => failure);
  const written = () => JSON.parse(JSON.stringify(router.saved())) as { tasks: Record<string, unknown>[] };
  const exhausted = (resetsAt: number): Reading => ({ at: now, remaining: 0, windows: [{ label: "session", remaining: 0, resetsAt }] });
  const close = async (left: Readonly<Record<number, Partial<JobResult>>> = {}, limitMs = 1000) => {
    const closing = router.shutdown(limitMs);
    Object.entries(left).forEach(([call, extra]) => end(Number(call), { failure: "agent", report: "", ...extra }));
    await closing;
    return written();
  };
  const restart = async (left: Readonly<Record<number, Partial<JobResult>>> = {}) => {
    router = open(await close(left));
  };
  const isOver = async (closing: Promise<void>) => {
    const later = new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), 120);
    });
    return Promise.race([closing.then(() => true), later]);
  };

  beforeEach(() => {
    runners = {};
  });

  it("stops the agents, waits for them and marks each task whose agent ended", async () => {
    const stops: string[] = [];
    launch.mockImplementation((given) => () => stops.push(given.id));
    await send({ check: "npm test" });
    await send({ to: "grok", check: "npm test" });
    const closing = router.shutdown(5000);
    expect(stops).toEqual(["1", "2"]);
    now += 500;
    end(0, { failure: "agent", place });
    expect(await isOver(closing)).toBe(false);
    end(1, { failure: "check", place: "C:/runs/b", tokens: 7 });
    await closing;
    expect(written().tasks).toMatchObject([
      { state: "working", place, stopped: { at: now, tokens: null } },
      { state: "working", place: "C:/runs/b", stopped: { at: now, tokens: 7 } },
    ]);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it("waits for a change that is being applied", async () => {
    await send({ check: "npm test" });
    end(0, { place });
    const applied = Promise.withResolvers<string>();
    settle.mockReturnValueOnce(applied.promise);
    const decided = decide("accept");
    const closing = router.shutdown(5000);
    expect(await isOver(closing)).toBe(false);
    applied.resolve("The change is now in the project.");
    await Promise.all([decided, closing]);
    expect(task()).toMatchObject({ state: "done", decision: "accept" });
  });

  it("returns the task to the queue with the same role, difficulty, check and share, and continues in the same worktree", async () => {
    roles.set("tester", () => "Approved instructions\n");
    await send({ role: "tester", difficulty: "hard", reason: "big", check: "npm test", share: ["var"], title: "Cart" });
    launch.mock.calls[0]?.[2](place);
    const before = task();
    await restart({ 0: { place } });
    expect(task()).toMatchObject({
      id: "1", state: "queued", role: "tester", difficulty: "hard", check: "npm test", share: ["var"], title: "Cart", place, unfinished: true, failure: null, decision: null, startedAt: null,
    });
    expect(task()?.stopped).toBeUndefined();
    router.dispatch();
    expect(launch).toHaveBeenCalledTimes(1);
    router.resume();
    expect(job(1)).toEqual({ ...job(0), place, unfinished: true });
    expect(briefOf(job(1)!, true)).toContain("The work in this folder is unfinished.");
    expect(task()).toMatchObject({ state: "working", toSource: before?.toSource, sentAt: before?.sentAt });
    end(1, { place });
    expect(task()).toMatchObject({ state: "done", failure: null, decision: "wait", place });
    expect(await read()).toContain("Whipster was restarted during this task, so it went on in a new run.");
  });

  it("goes back to the agent that began, and to the next one when that one is out of its limit", async () => {
    limits = { codex: 40, grok: 30 };
    await send({ check: "npm test" });
    const saved = await close({ 0: { place } });
    limits = { codex: 40, grok: 90 };
    router = open(saved);
    router.resume();
    expect(clients()).toEqual(["codex", "codex"]);
    limits = { codex: 1, grok: 90 };
    router = open(saved);
    router.resume();
    expect(job(2)).toMatchObject({ client: "grok", place, unfinished: true });
  });

  it.each([
    ["was killed", () => Promise.resolve(written())],
    ["closed before the agent ended", () => close({}, 60)],
    ["closed while a process of the agent was still alive", () => close({ 0: { place, isAlive: true } })],
  ])("does not touch a task again when Whipster %s, because its agent may still work", async (_name, leaveIt) => {
    await send({ check: "npm test" });
    await send({ to: "codex" });
    launch.mock.calls[0]?.[2](place);
    router = open(await leaveIt());
    router.resume();
    expect(task()).toMatchObject({ state: "failed", failure: "restart", decision: "wait", place, result: expect.stringContaining("Whipster was closed") });
    expect(launch.mock.calls.slice(1).map(([given]) => given.id)).not.toContain("1");
    expect(router.past().runs).toMatchObject([{ failure: "restart", moved: false }]);
  });

  it("ends the queue too after a crash, as before", async () => {
    await send({ to: "codex" });
    await send({ to: "codex" });
    router = open(written());
    router.resume();
    expect(failures()).toEqual(["restart", "restart"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("returns a task only once: the second interruption ends it and offers its work", async () => {
    await send({ check: "npm test" });
    await restart({ 0: { place } });
    router.resume();
    await restart({ 1: { place } });
    router.resume();
    expect(launch).toHaveBeenCalledTimes(2);
    expect(task()).toMatchObject({ state: "failed", failure: "restart", decision: "wait", place });
    await decide("redo", "Finish it");
    expect(job(2)).toMatchObject({ place, unfinished: true, notes: "Finish it" });
  });

  it("records a second interruption with its tokens and end, without the time Whipster was closed", async () => {
    await send({ check: "npm test" });
    await restart({ 0: { place, tokens: 5 } });
    router.resume();
    now += 1000;
    const saved = await close({ 1: { place, tokens: 7 } });
    const ended = now;
    expect(saved.tasks[0]).not.toHaveProperty("stopped");
    now += 60_000;
    router = open(saved);
    expect(task()).toMatchObject({ state: "failed", failure: "restart", tokens: 12, endedAt: ended });
    expect(task()).not.toHaveProperty("cutOff");
    expect(router.past().runs).toMatchObject([{ tokens: 5, moved: true }, { failure: "restart", moved: false, at: ended, ms: 1000, tokens: 7 }]);
  });

  it.each([
    ["had a process that was still alive", { 0: { place, isAlive: true, tokens: 7 } }, 7],
    ["did not end in time", {}, null],
  ])("records the end of a run that %s, and does not offer it to a version that would resume it", async (_name, left, tokens) => {
    await send({ check: "npm test" });
    now += 1000;
    const saved = await close(left, 60);
    const ended = now;
    expect(saved.tasks[0]).not.toHaveProperty("stopped");
    now += 60_000;
    router = open(saved);
    expect(task()).toMatchObject({ state: "failed", failure: "restart", endedAt: ended });
    expect(router.past().runs).toMatchObject([{ at: ended, ms: 1000, tokens }]);
  });

  it("reads the end of a second interruption that is marked as stopped", async () => {
    await send({ check: "npm test" });
    const saved = await close({ 0: { place, tokens: 7 } });
    const ended = now;
    now += 60_000;
    router = open({ ...saved, tasks: saved.tasks.map((item) => Object.assign({}, item, { resumed: true })) });
    expect(task()).toMatchObject({ state: "failed", failure: "restart", endedAt: ended });
    expect(router.past().runs).toMatchObject([{ at: ended, ms: 0, tokens: 7 }]);
  });

  it("does not spend that one return on a second restart before the task started again", async () => {
    await send({ check: "npm test" });
    await restart({ 0: { place } });
    await restart();
    expect(task()).toMatchObject({ state: "queued", place, unfinished: true });
    router.resume();
    expect(job(1)).toMatchObject({ place, unfinished: true });
    expect(router.past().runs).toHaveLength(1);
  });

  it("forgets the clean end as soon as the next start has saved its state", async () => {
    await send({ check: "npm test" });
    await send({ to: "codex" });
    let saved: unknown = await close({ 0: { place } });
    router = open(saved, () => {
      saved = written();
    });
    await Promise.resolve();
    expect(JSON.stringify(saved)).not.toContain("stopped");
    router = open(saved);
    router.resume();
    expect(failures()).toEqual(["restart", "restart"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("takes no old mark for a clean end when a task cancelled during the closing is sent back and then cut off", async () => {
    await send({ check: "npm test" });
    const closing = router.shutdown(1000);
    end(0, { failure: "agent", place });
    router.cancel("1");
    await closing;
    const { tasks, ...rest } = written();
    expect(tasks).toMatchObject([{ state: "failed", failure: "user", stopped: { at: now } }]);
    router = open({ ...rest, tasks: tasks.map((item) => Object.assign({}, item, { decision: "wait" })) });
    await decide("redo", "Finish it");
    expect(task()?.state).toBe("working");
    router = open(written());
    expect(task()).toMatchObject({ state: "failed", failure: "restart" });
  });

  it("keeps the place in the queue: the interrupted task first, then the others, and new ones last", async () => {
    await send({ to: "codex", check: "npm test" });
    await send({ to: "codex" });
    await send({ to: "codex" });
    await restart({ 0: { place } });
    expect(states()).toEqual(["queued", "queued", "queued"]);
    expect((await send({ to: "codex" })).text).toContain("is in the queue, because Whipster has just started and reads the limits first");
    expect(launch).toHaveBeenCalledTimes(1);
    router.resume();
    end(1);
    end(2);
    end(3);
    expect(launch.mock.calls.slice(1).map(([given]) => given.id)).toEqual(["1", "2", "3", "4"]);
  });

  it("takes a task sent while it closes and starts it after the next start", async () => {
    await send({ to: "codex" });
    const closing = router.shutdown(1000);
    expect((await send({ to: "grok" })).text).toContain("is in the queue, because Whipster is closing");
    end(0, { failure: "agent" });
    await closing;
    router = open(written());
    router.resume();
    expect(launch.mock.calls.slice(1).map(([given]) => given.id)).toEqual(["1", "2"]);
  });

  it("counts the interrupted run once, without the time Whipster was closed, and no round, failure or rating", async () => {
    await send({ check: "npm test" });
    end(0, { place, tokens: 5 });
    await decide("redo", "Add prices");
    now += 1000;
    await restart({ 1: { place, tokens: 10 } });
    now += 60_000;
    router.resume();
    end(2, { place, tokens: 20 });
    expect(task()).toMatchObject({ rounds: 1, failed: [], tokens: 35, rating: { outcome: "rework" }, notes: "Add prices", decision: "wait" });
    expect(router.past().runs).toMatchObject([
      { failure: null, tokens: 5 },
      { failure: "restart", moved: true, ms: 1000, tokens: 10 },
      { failure: null, moved: false, ms: 0, tokens: 20 },
    ]);
    expect(router.past().decisions).toHaveLength(1);
  });

  it("continues a correction with its notes", async () => {
    await send({ check: "npm test" });
    end(0, { place });
    await decide("redo", "Add prices");
    await restart({ 1: { place: "" } });
    router.resume();
    expect(job(2)).toMatchObject({ place, unfinished: true, notes: "Add prices" });
  });

  it("starts again when the interrupted run had changed nothing", async () => {
    await send({ check: "npm test" });
    launch.mock.calls[0]?.[2](place);
    await restart({ 0: { place: "" } });
    router.resume();
    expect(job(1)).toMatchObject({ place: "" });
    expect(job(1)).not.toHaveProperty("unfinished");
  });

  it.each([
    ["worktree", place],
    ["folder", FOLDER],
  ])("ends with a clear reason when the %s of the task is gone", async (_name, gone) => {
    await send({ check: "npm test" });
    const saved = await close({ 0: { place } });
    realPath.mockImplementation((path) => (path === gone ? null : path));
    router = open(saved);
    router.resume();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(task()).toMatchObject({ state: "failed", failure: "setup", decision: gone === place ? null : "wait" });
    expect(await read()).toContain(`Whipster was restarted before this task ended, and ${gone} is gone`);
  });

  it("ends a queued task whose folder is gone, and starts the others", async () => {
    await send({ to: "codex" });
    await send({ to: "codex", folder: `${FOLDER}/web` });
    await send({ to: "codex" });
    const saved = await close({ 0: {} });
    realPath.mockImplementation((path) => (path === `${FOLDER}/web` ? null : path));
    router = open(saved);
    router.resume();
    end(1);
    expect(states()).toEqual(["done", "failed", "working"]);
  });

  it("gives the lead that waits the result under the same id", async () => {
    await send({ check: "npm test" });
    await restart({ 0: { place } });
    router.resume();
    const waiting = router.call(lead, "wait_for_result", { id: "1" });
    end(1, { report: "all prices added", place });
    expect((await waiting).text).toContain("all prices added");
  });

  it("tells a lead that waits while Whipster closes to ask again under the same id", async () => {
    await send();
    const closing = router.shutdown(1000);
    const waiting = router.call(lead, "wait_for_result", { id: "1" });
    end(0, { failure: "agent" });
    await closing;
    expect((await waiting).text).toBe(
      "Whipster is closing, so task 1 has no report yet. Do not send it again: call wait_for_result with id 1 once Whipster runs.",
    );
  });

  it("keeps a run that finished while Whipster was closing, and starts no judge for it", async () => {
    routing = flow({ decider: "grok" });
    await send({ check: "npm test" });
    await restart({ 0: { failure: null, report: "finished", place } });
    router.resume();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(task()).toMatchObject({ state: "done", decision: "wait", place, result: "finished" });
  });

  it("ends a run that had used up its time, instead of giving it more", async () => {
    await send({ check: "npm test" });
    await restart({ 0: { failure: "timeout", place } });
    expect(task()).toMatchObject({ state: "failed", failure: "timeout", decision: "wait" });
  });

  it("keeps a finished change for a decision when it stops the agent that was judging it", async () => {
    routing = flow({ decider: "grok" });
    await send({ check: "npm test" });
    end(0, { place });
    expect(job(1)).toMatchObject({ judges: true });
    await restart({ 1: {} });
    router.resume();
    expect(launch).toHaveBeenCalledTimes(2);
    expect(task()).toMatchObject({ state: "done", failure: null, decision: "wait", place });
  });

  it("returns a task whose agent had just run out of its limit", async () => {
    refreshLimits = () => new Promise(() => {});
    router = open();
    await send({ to: "codex", check: "npm test" });
    end(0, { failure: "limit", place, tokens: 3 });
    const saved = await close();
    limits = { codex: exhausted(now + 60_000) };
    router = open(saved);
    router.resume();
    expect(task()).toMatchObject({ state: "queued", place, unfinished: true, waitUntil: now + 60_000, tokens: 3 });
    now += 60_000;
    router.dispatch();
    expect(job(1)).toMatchObject({ client: "codex", place, unfinished: true });
    router.stopAll();
  });

  it("keeps the wait for a reset, and gives an interrupted task that had waited a new day", async () => {
    limits = { codex: exhausted(now + 1000) };
    await send({ to: "codex" });
    await restart();
    expect(task()).toMatchObject({ state: "queued", waitUntil: now + 1000 });
    now += 1000;
    router.resume();
    expect(states()).toEqual(["working"]);
    now += 86_400_000;
    await restart({ 0: {} });
    limits = {};
    router.resume();
    expect(states()).toEqual(["working"]);
  });

  it("does not give the task to an agent the approval did not name", async () => {
    routing = { ...flow({ ask: true }), paused: ["grok"] };
    await send({ check: "npm test" });
    const saved = await close({ 0: { place } });
    routing = { ...flow({ ask: true }), paused: ["codex"] };
    router = open(saved);
    router.resume();
    expect(clients()).toEqual(["codex"]);
    expect(task()).toMatchObject({ state: "failed", failure: "nobody" });
  });

  describe("a queued task that the user approved for one agent", () => {
    const only = (paused: "codex" | "grok"): Routing => ({ ...flow({ ask: true }), paused: [paused] });
    const queued = async () => {
      routing = only("grok");
      await send();
      await send({ check: "npm test" });
      expect(task("2")).toMatchObject({ state: "queued", approved: ["codex"] });
      expect(task("2")?.waitSince).toBeUndefined();
      await restart({ 0: { failure: null } });
    };

    it("does not go to another one when the pool changed over the restart", async () => {
      await queued();
      routing = only("codex");
      router.resume();
      expect(clients()).toEqual(["codex"]);
      expect(task("2")).toMatchObject({ state: "failed", failure: "nobody" });
    });

    it("does not go to another one after its first run failed", async () => {
      await queued();
      router.resume();
      routing = flow({ ask: true });
      end(1, { failure: "agent" });
      expect(clients()).toEqual(["codex", "codex"]);
      expect(task("2")).toMatchObject({ state: "failed", failure: "agent" });
    });

    it("keeps to the approval over further restarts", async () => {
      await queued();
      router.resume();
      end(1, { place });
      router = open(written());
      routing = only("codex");
      expect((await decide("redo", "Add prices", "2")).text).toContain("Nobody can correct this change now");
      expect(clients()).toEqual(["codex", "codex"]);
    });

    it("still goes to the approved one", async () => {
      await queued();
      routing = flow({ ask: true });
      limits = { codex: 30, grok: 90 };
      router.resume();
      expect(clients()).toEqual(["codex", "codex"]);
    });
  });

  it.each([
    ["interrupted", { 0: { place } }, "1"],
    ["queued", { 0: { failure: null } }, "2"],
  ])("does not start a task that was %s when its role changed meanwhile", async (_name, left, id) => {
    roles.set("tester", () => "Approved instructions");
    await send({ to: "codex", role: "tester", check: "npm test" });
    await send({ to: "codex", role: "tester" });
    const saved = await close(left);
    roles.set("tester", () => "Other instructions");
    router = open(saved);
    router.resume();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(task(id)).toMatchObject({ state: "failed", failure: "setup", result: expect.stringContaining("role of this task was changed") });
  });

  it("starts a queued task with its role once the agent is free", async () => {
    roles.set("tester", () => "Approved instructions");
    await send({ to: "codex" });
    await send({ to: "codex", role: "tester" });
    await restart({ 0: {} });
    router.resume();
    end(1);
    expect(job(2)?.text).toBe("Approved instructions\n\nFix the cart");
  });

  it("starts an agent with its own command afresh and names the worktree it left", async () => {
    runners = { codex: OWN };
    await send({ to: "codex", check: "npm test" });
    await restart({ 0: { place: "C:/own/a" } });
    router.resume();
    expect(job(1)).toMatchObject({ client: "codex", place: "" });
    expect(job(1)).not.toHaveProperty("unfinished");
    end(1, { place: "C:/own/b" });
    expect(await read()).toContain("Earlier work stays in C:/own/a");
  });

  it("tells the agent of a task with an output folder that its results are unfinished", async () => {
    await send({ output: "var/research" });
    await restart({ 0: {} });
    router.resume();
    expect(job(1)).toMatchObject({ output: "var/research", place: "", unfinished: true });
    expect(briefOf(job(1)!)).toContain("The results in var/research are unfinished.");
    expect(briefOf(job(0)!)).not.toContain("unfinished");
  });

  it("leaves the parts of a task as they are after a crash, but returns the task itself", async () => {
    routing = parseRouting({
      active: "f",
      flows: [{
        id: "f",
        main: "claude-desktop",
        pools: [
          { name: "team", providers: ["codex"], ask: false, background: true, delegate: true },
          { name: "code", providers: ["grok"], ask: false, background: true },
        ],
      }],
    });
    runners = { codex: OWN };
    await send({ kind: "team", delegate: true });
    await router.call({ ...worker, id: "background:1" }, "send_task", { kind: "code", task: "Part", check: "npm run known" });
    await restart({ 0: {}, 1: { place } });
    router.resume();
    expect(task("1")).toMatchObject({ state: "working", delegate: true, children: 1 });
    expect(task("2")).toMatchObject({ state: "failed", failure: "restart", decision: "wait", place });
    expect(clients()).toEqual(["codex", "grok", "codex"]);
    expect(job(2)?.token).not.toBe(job(0)?.token);
  });

  describe("a judge that answers redo while Whipster closes", () => {
    const REDO = { failure: null, report: "Add prices\nVERDICT: redo" };

    it("starts nothing for a part, whose change waits for a decision after the next start", async () => {
      routing = parseRouting({
        active: "f",
        flows: [{
          id: "f",
          main: "claude-desktop",
          pools: [
            { name: "team", providers: ["codex"], ask: false, background: true, delegate: true },
            { name: "code", providers: ["claude-cli"], ask: false, background: true, decider: "grok" },
          ],
        }],
      });
      runners = { codex: OWN };
      await send({ kind: "team", delegate: true });
      await router.call({ ...worker, id: "background:1" }, "send_task", { kind: "code", task: "Part", check: "npm run known" });
      end(1, { place });
      expect(job(2)).toMatchObject({ judges: true, client: "grok" });
      await restart({ 0: {}, 2: REDO });
      expect(launch).toHaveBeenCalledTimes(3);
      expect(task("2")).toMatchObject({ state: "done", failure: null, decision: "wait", rounds: 0, place, earlier: expect.stringContaining("Add prices") });
      expect(task("2")?.earlier).toContain("Whipster is closing");
      expect(task("2")?.earlier).not.toContain("No agent is free");
      expect(router.past().decisions).toEqual([]);
      router.resume();
      expect((await decide("redo", "Add prices", "2")).error).toBe(false);
      expect(job(4)).toMatchObject({ client: "claude", place, notes: "Add prices" });
    });

    it("sends the task back after the next start", async () => {
      routing = flow({ decider: "grok" });
      await send({ to: "codex", check: "npm test" });
      end(0, { place });
      await restart({ 1: REDO });
      expect(launch).toHaveBeenCalledTimes(2);
      expect(task()).toMatchObject({ state: "queued", rounds: 1 });
      router.resume();
      expect(job(2)).toMatchObject({ client: "codex", place, notes: expect.stringContaining("Add prices") });
    });
  });

  it("starts no part when the closing begins while the part is being stored", async () => {
    routing = flow({ delegate: true });
    runners = { codex: OWN };
    router = open(undefined, () => {
      if (router?.snapshot().length === 2) {
        router.stopAll();
      }
    });
    await send({ to: "codex", delegate: true });
    await router.call({ ...worker, id: "background:1" }, "send_task", { kind: "code", task: "Part", to: "grok" });
    expect(router.snapshot()).toHaveLength(2);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("ends a task in an open session, as before", async () => {
    routing = flow({ background: false });
    sessions = [lead, worker];
    await send({ to: "codex" });
    router.onStop(worker, "", false);
    await restart();
    expect(task()).toMatchObject({ state: "failed", failure: "restart" });
  });

  it("writes a state that the previous version reads as an interrupted task, and reads the one that version writes", async () => {
    await send({ check: "npm test" });
    await send({ to: "codex" });
    const saved = await close({ 0: { place, tokens: 4 } });
    const NEW = new Set(["stopped", "resumed"]);
    const older = saved.tasks.map((item) => Object.fromEntries(Object.entries(item).filter(([key]) => !NEW.has(key))));
    expect(older).toMatchObject([{ state: "working", failure: null, place, tokens: 4 }, { state: "queued" }]);
    expect(saved).toMatchObject({ last: 2, history: { runs: [] } });
    router = open({ ...saved, tasks: older });
    router.resume();
    expect(failures()).toEqual(["restart", "restart"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it.each([true, {}, { at: "now" }, { at: -1 }])("takes the damaged mark %j for none", async (stopped) => {
    await send();
    const saved = await close({ 0: {} });
    router = open({ ...saved, tasks: saved.tasks.map((item) => Object.assign({}, item, { stopped })) });
    expect(task()).toMatchObject({ state: "failed", failure: "restart" });
  });
});

describe("the rating of a task", () => {
  const ASKS = "call rate_task with id 1";
  const VERDICT_OUTCOMES = [["accept", "accepted"], ["redo", "rework"], ["reject", "rejected"]] as const;
  const work = async () => {
    await send({ check: "npm test" });
    end(0, { place: "C:/runs/a" });
  };
  const rate = (outcome: string, extra: object = {}) => router.call(lead, "rate_task", { id: "1", outcome, cause: "agent", ...extra });
  const rating = () => router.snapshot()[0]?.rating;

  it.each(VERDICT_OUTCOMES)("follows the lead's %s as %s without a made-up cause, also after a restart", async (verdict, outcome) => {
    await work();
    await decide(verdict, "Add prices");
    expect(rating()).toEqual({ outcome });
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(rating()).toEqual({ outcome });
  });

  it.each(VERDICT_OUTCOMES)("follows the user's %s as %s", async (verdict, outcome) => {
    routing = flow({ decider: "user" });
    await work();
    await router.decideByUser("1", verdict, "Add prices");
    expect(rating()).toEqual({ outcome });
  });

  it.each(VERDICT_OUTCOMES)("follows the %s of a deciding agent as %s", async (verdict, outcome) => {
    routing = flow({ decider: "grok" });
    await work();
    end(1, { report: `VERDICT: ${verdict}` });
    await vi.waitFor(() => expect(rating()).toEqual({ outcome }));
  });

  it("stays empty after a decision that failed, until one succeeds", async () => {
    await work();
    settle.mockRejectedValueOnce(new Error("patch does not apply"));
    expect((await decide("accept")).error).toBe(true);
    expect(rating()).toBeNull();
    limits = { codex: 1, grok: 1 };
    expect((await decide("redo", "Add prices")).error).toBe(true);
    expect(rating()).toBeNull();
    await decide("accept");
    expect(rating()).toEqual({ outcome: "accepted" });
  });

  it.each([
    ["accept", { outcome: "rework", cause: "card", note: "Prices were not in the task" }],
    ["reject", { outcome: "rejected" }],
  ])("of a change once sent back keeps the cause the lead gave only while it stays rework, after a later %s", async (verdict, expected) => {
    await work();
    await decide("redo", "Add prices");
    await rate("rework", { cause: "card", note: "Prices were not in the task" });
    end(1, { place: "C:/runs/a" });
    await decide(verdict);
    expect(rating()).toEqual(expected);
  });

  it.each([
    ["accepted", "accept", "accepted"],
    ["accepted", "redo", "rework"],
    ["accepted", "reject", "rejected"],
    ["rework", "accept", "rework"],
    ["rework", "redo", "rework"],
    ["rework", "reject", "rejected"],
    ["rejected", "accept", "rejected"],
    ["rejected", "redo", "rejected"],
    ["rejected", "reject", "rejected"],
    ["abandoned", "accept", "accepted"],
    ["abandoned", "redo", "rework"],
    ["abandoned", "reject", "rejected"],
  ])("given as %s before the decision %s ends as %s, with the cause and note only if it did not change", async (given, verdict, outcome) => {
    await work();
    await rate(given, { note: "Prices are missing" });
    await decide(verdict, "Add prices");
    expect(rating()).toEqual(given === outcome ? { outcome, cause: "agent", note: "Prices are missing" } : { outcome });
  });

  it.each([
    ["accept", "accepted", "accepted"],
    ["accept", "rework", "rework"],
    ["accept", "rejected", "rejected"],
    ["accept", "abandoned", "abandoned"],
    ["redo", "accepted", "rework"],
    ["redo", "rework", "rework"],
    ["redo", "rejected", "rejected"],
    ["redo", "abandoned", "abandoned"],
    ["reject", "accepted", "rejected"],
    ["reject", "rework", "rejected"],
    ["reject", "rejected", "rejected"],
    ["reject", "abandoned", "abandoned"],
  ])("after the decision %s, given as %s, ends as %s with the cause and note", async (verdict, given, outcome) => {
    await work();
    await decide(verdict, "Add prices");
    await rate(given, { note: "Prices are missing" });
    expect(rating()).toEqual({ outcome, cause: "agent", note: "Prices are missing" });
  });

  it("loses the cause and note of an early accepted when the change is then rejected", async () => {
    await work();
    await rate("accepted", { cause: "none", note: "Looks good" });
    await decide("reject");
    expect(rating()).toEqual({ outcome: "rejected" });
  });

  it("stays rejected against a later accepted or rework, takes the cause and note, and says so", async () => {
    await work();
    await decide("reject");
    expect(await rate("accepted", { note: "Wrong file" })).toEqual({
      error: false, text: "Task 1 stays rated rejected, because its change was rejected. The cause and note were saved.",
    });
    expect(rating()).toEqual({ outcome: "rejected", cause: "agent", note: "Wrong file" });
    await rate("rework");
    expect(rating()).toEqual({ outcome: "rejected", cause: "agent" });
  });

  it("can become abandoned after a correction, but not accepted", async () => {
    await work();
    await decide("redo", "Add prices");
    expect((await rate("abandoned")).text).toBe("Task 1 rated abandoned.");
    expect(rating()).toEqual({ outcome: "abandoned", cause: "agent" });
    expect((await rate("accepted")).text).toContain("stays rated rework, because its change was sent back");
    expect(rating()).toEqual({ outcome: "rework", cause: "agent" });
  });

  it("takes the cause of an accepted change from the lead, who has to name one", async () => {
    await work();
    await decide("accept");
    expect(await rate("accepted", { cause: undefined })).toEqual({ error: true, text: "Give a valid outcome, cause and optional text note." });
    expect(rating()).toEqual({ outcome: "accepted" });
    expect((await rate("accepted", { cause: "none" })).text).toBe("Task 1 rated accepted.");
    expect(rating()).toEqual({ outcome: "accepted", cause: "none" });
  });

  it("loads from an older file as it was, where a change sent back still cannot become accepted", async () => {
    const old = { from: lead.id, fromSource: "claude-desktop", toSource: "codex", state: "done", decision: "accept" };
    const given = { outcome: "accepted", cause: "none", note: "Fine" };
    router = open({ last: 2, tasks: [{ ...old, id: "1", rounds: 1, rating: null }, { ...old, id: "2", rating: given }] });
    expect(router.snapshot().map((task) => task.rating)).toEqual([null, given]);
    await rate("accepted");
    expect(rating()).toEqual({ outcome: "rework", cause: "agent" });
  });

  it("is asked for in the report of a task without a change until the lead gives it", async () => {
    await send();
    end(0, { report: "Two findings" });
    expect(await read()).toContain(ASKS);
    await rate("accepted", { cause: "none" });
    expect(await read()).not.toContain(ASKS);
  });

  it("is not asked for while a change waits for a decision, nor after it", async () => {
    await work();
    expect(await read()).not.toContain(ASKS);
    await decide("accept");
    expect(await read()).not.toContain(ASKS);
  });

  it("is not asked of a sender that no longer leads the flow", async () => {
    await send();
    end(0);
    routing = parseRouting({ active: "f", flows: [{ id: "f", main: "grok", pools: [{ name: "code", providers: ["codex"], background: true }] }] });
    const text = await read();
    expect(text).toContain("finished task 1");
    expect(text).not.toContain(ASKS);
  });
});

describe("history", () => {
  const run = { at: 1, source: "codex", pool: "code", failure: null, moved: false, ms: 10, tokens: 4 };

  it("survives junk and forgets old entries", () => {
    const parsed = parseHistory({ runs: [run, { ...run, source: "x" }, { ...run, ms: -1 }], decisions: [{ ...run, verdict: "accept" }, run], answers: [{ at: 1, ms: 1, answer: "deny" }, 5] }, 2);
    expect([parsed.runs.length, parsed.decisions.length, parsed.answers.length]).toEqual([1, 1, 1]);
    const kept = parseHistory({ kept: [{ at: 1, source: "codex", reason: " venv " }, { at: 1, source: "codex", reason: "" }, { at: 1, source: "x", reason: "y" }] }, 2).kept;
    expect(kept).toEqual([{ at: 1, source: "codex", reason: "venv" }]);
    expect(parseHistory({ runs: [run] }, 40 * 86_400_000).runs).toEqual([]);
  });

  it("sums up every agent", () => {
    const history = parseHistory({ runs: [run, { ...run, ms: 30, tokens: null, failure: "check" }, { ...run, source: "grok", tokens: null }] }, 2);
    expect(scores(history, "source")).toEqual([
      { name: "codex", runs: 2, done: 1, moved: 0, accepted: 0, decided: 0, ms: 20, tokens: 4 },
      { name: "grok", runs: 1, done: 1, moved: 0, accepted: 0, decided: 0, ms: 10, tokens: null },
    ]);
    expect([median([]), median([3, 1, 2])]).toEqual([0, 2]);
  });
});

describe("the tasks of a lead whose session ended", () => {
  const heir: Session = { ...lead, id: "claude-desktop:2" };
  const ask = (from: Session, tool: string, args: object = {}) => router.call(from, tool, { id: "1", ...args });
  const close = (next: Session = heir) => {
    sessions = [next];
    router.drop(lead.id);
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("go to a new session of the same tool in the same folder, which reads the report and accepts the change", async () => {
    await send({ check: "npm test", folder: `${FOLDER}/cart` });
    await send({ folder: `${FOLDER}/menu` });
    close();
    const waiting = ask(heir, "wait_for_result");
    end(0, { report: "Cart fixed", place: "C:/runs/a" });
    expect((await waiting).text).toContain("Cart fixed");
    expect(await ask(heir, "decide_change", { verdict: "accept" })).toEqual({ text: "The change is now in the project.", error: false });
    expect(settle).toHaveBeenCalledWith(`${FOLDER}/cart`, "C:/runs/a", "accept", undefined);
    expect(router.snapshot()).toMatchObject([{ from: heir.id, decision: "accept" }, { from: lead.id, state: "working" }]);
  });

  it("can be taken over with the decision alone, also after a restart of Whipster", async () => {
    await send({ check: "npm test", folder: `${FOLDER}/cart` });
    end(0, { place: "C:/runs/a" });
    router = open(JSON.parse(JSON.stringify(router.saved())));
    sessions = [heir];
    expect((await ask(heir, "decide_change", { verdict: "reject" })).error).toBe(false);
    expect(router.snapshot()).toMatchObject([{ from: heir.id, decision: "reject" }]);
  });

  it("stay open after ten minutes only when they were taken over", async () => {
    await send({ folder: `${FOLDER}/cart` });
    await send({ folder: `${FOLDER}/menu` });
    close();
    const waiting = ask(heir, "wait_for_result");
    vi.advanceTimersByTime(ADOPTION_MS - 1);
    expect((await waiting).text).toContain("is not finished yet");
    expect(router.snapshot()).toMatchObject([{ state: "working" }, { state: "working" }]);
    vi.advanceTimersByTime(1);
    expect(router.snapshot()).toMatchObject([
      { state: "working", from: heir.id },
      { state: "failed", failure: "closed", result: "The session that sent this task was closed." },
    ]);
  });

  it("stay with their sender when its session comes back within ten minutes", async () => {
    await send();
    close(lead);
    vi.advanceTimersByTime(ADOPTION_MS);
    expect(router.snapshot()).toMatchObject([{ state: "working", from: lead.id }]);
    end(0, { report: "Cart fixed" });
    expect(await read()).toContain("Cart fixed");
  });

  it.each([
    ["another tool leads", { id: "codex:2", source: "codex" }, "codex", false],
    ["the new session works in another folder", { id: "claude-desktop:2", cwd: "C:/work/other" }, "claude-desktop", false],
    ["the new session works in a subfolder", { id: "claude-desktop:2", cwd: `${FOLDER}/cart` }, "claude-desktop", false],
    ["the sender is still open", { id: "claude-desktop:2" }, "claude-desktop", true],
  ] as const)("are refused when %s", async (_name, extra, main, stays) => {
    await send({ check: "npm test" });
    end(0, { place: "C:/runs/a" });
    const stranger: Session = { ...lead, ...extra };
    sessions = stays ? [lead, stranger] : [stranger];
    routing = parseRouting({ active: "f", flows: [{ id: "f", main, pools: [{ name: "code", providers: ["grok"], ask: false, background: true }] }] });
    expect(await ask(stranger, "wait_for_result")).toEqual({ text: "You have no task with this id.", error: true });
    expect(await ask(stranger, "decide_change", { verdict: "accept" })).toEqual({ text: "No change of yours waits for a decision under this id.", error: true });
    expect(settle).not.toHaveBeenCalled();
    expect(router.snapshot()).toMatchObject([{ from: lead.id, decision: "wait" }]);
  });
});

describe("the token of a run", () => {
  const delegating = () => flow({ delegate: true });
  const token = (at = 0) => launch.mock.calls[at]?.[0].token ?? "";

  beforeEach(() => {
    routing = delegating();
  });

  it("needs both the pool and the lead, and is 256 random bits", async () => {
    await send();
    expect(launch.mock.calls[0]?.[0].token).toBeUndefined();
    end(0);
    routing = flow();
    expect(await send({ delegate: true })).toEqual({ text: expect.stringContaining("Delegation is off for the pool code"), error: true });
    routing = flow({ delegate: true, background: false });
    expect((await send({ delegate: true })).text).toContain("work in the background");
    expect(launch).toHaveBeenCalledTimes(1);
    routing = delegating();
    await send({ delegate: true });
    expect(token(1)).toMatch(/^[0-9a-f]{64}$/u);
    expect(router.snapshot().map(({ delegate }) => delegate)).toEqual([false, true]);
  });

  it("names its task only for its own client and only while that attempt runs", async () => {
    await send({ delegate: true });
    expect(router.taskOfRun(token(), "codex")).toMatchObject({ id: "1", to: "background:1", cwd: FOLDER });
    expect(router.taskOfRun(token(), "grok")).toBeNull();
    expect(router.taskOfRun(`${token().slice(1)}x`, "codex")).toBeNull();
    expect(router.taskOfRun("", "codex")).toBeNull();
    end(0, { failure: "limit" });
    expect(token(1)).not.toBe(token(0));
    expect(router.taskOfRun(token(0), "codex")).toBeNull();
    expect(router.taskOfRun(token(0), "grok")).toBeNull();
    expect(router.taskOfRun(token(1), "grok")).toMatchObject({ id: "1" });
    end(1);
    expect(router.taskOfRun(token(1), "grok")).toBeNull();
  });

  it("dies when the task is cancelled, judged or sent back, and when the pool stops allowing it", async () => {
    await send({ delegate: true });
    router.cancel("1");
    expect(router.taskOfRun(token(0), "codex")).toBeNull();
    await send({ delegate: true, check: "npm run known" });
    routing = flow();
    expect(router.taskOfRun(token(1), "codex")).toBeNull();
    routing = delegating();
    end(1, { place: "C:/runs/a" });
    await decide("redo", "again", "2");
    expect(router.taskOfRun(token(1), "codex")).toBeNull();
    expect(router.taskOfRun(token(2), "codex")).toMatchObject({ id: "2" });
    routing = flow({ delegate: true, decider: "grok" });
    end(2, { place: "C:/runs/a" });
    expect(router.taskOfRun(token(2), "codex")).toBeNull();
    expect(launch.mock.calls[3]?.[0]).toMatchObject({ judges: true });
    expect(launch.mock.calls[3]?.[0].token).toBeUndefined();
  });

  it("is never saved or reported", async () => {
    await send({ delegate: true });
    expect(JSON.stringify(router.saved())).not.toContain(token());
    end(0);
    expect(await read()).not.toContain(token());
  });

  it("gives a session of a run only the list and its own reports", async () => {
    await send({ delegate: true });
    const run: Session = { ...lead, id: "background:1", source: "codex" };
    expect((await router.call(run, "list_agents", {})).text).toContain("a worker in this flow");
    const tools = ["rate_task", "wait_for_task", "finish_task"];
    const replies = await Promise.all(tools.map((tool) => router.call(run, tool, { kind: "code", task: "x", report: "x" })));
    expect(replies).toEqual(tools.map(() => ({ text: expect.stringContaining("Do it yourself"), error: true })));
    expect((await router.call(run, "wait_for_result", { id: "1" })).text).toBe("You have no task with this id.");
    expect(router.snapshot()).toMatchObject([{ state: "working" }]);
  });
});

describe("the family of a task", () => {
  it("loads old tasks as roots without delegation", () => {
    const old = { id: "7", from: "a", fromSource: "claude-desktop", to: "b", toSource: "codex", state: "done", returned: true };
    expect(parseTasks([old])).toMatchObject([{ parentId: null, rootId: "7", delegate: false, children: 0 }]);
    const [pool] = flow().flows[0]?.pools ?? [];
    expect(pool?.delegate).toBe(false);
  });

  it("counts every descendant on the root, finished ones too", async () => {
    const grok: Session = { ...lead, id: "grok:1", source: "grok" };
    routing = flow({ shared: true, background: false });
    sessions = [lead, worker, grok];
    await send({ to: "codex" });
    router.onStop(worker, "", false);
    await router.call(worker, "send_task", { kind: "code", task: "Part" });
    router.onStop(grok, "", false);
    router.onStop(grok, "done", false);
    await router.call(worker, "send_task", { kind: "code", task: "Another part" });
    router.onStop(grok, "", false);
    await router.call(grok, "send_task", { kind: "code", task: "Smaller part" });
    expect(router.snapshot()).toMatchObject([
      { id: "1", parentId: null, rootId: "1", children: 3 },
      { id: "2", parentId: "1", rootId: "1", children: 0, state: "done" },
      { id: "3", parentId: "1", rootId: "1", children: 0 },
      { id: "4", parentId: "3", rootId: "1", children: 0 },
    ]);
  });
});

describe("a manager", () => {
  const team = (code: object = {}, hire: object = {}): Routing =>
    parseRouting({
      active: "f",
      flows: [{
        id: "f",
        main: "claude-desktop",
        pools: [
          { name: "team", providers: ["codex"], ask: false, background: true, delegate: true, ...hire },
          { name: "code", providers: ["grok", "claude-cli"], pick: "order", ask: false, background: true, ...code },
        ],
      }],
    });
  const manager = (id = "1", source: Session["source"] = "codex"): Session => ({ ...lead, id: `background:${id}`, source });
  const hire = () => send({ kind: "team", delegate: true });
  const pass = (extra: object = {}, from = manager()) => router.call(from, "send_task", { kind: "code", task: "Part", ...extra });
  const passMany = async (count: number, first = 1): Promise<void> => {
    if (count > 0) {
      expect((await pass()).error).toBe(false);
      end(first);
      await passMany(count - 1, first + 1);
    }
  };
  const states = () => router.snapshot().map(({ state }) => state);
  const task = (id: string) => router.snapshot().find((item) => item.id === id);

  beforeEach(() => {
    routing = team();
  });

  it("passes work to a free agent at once and reads its report", async () => {
    await hire();
    expect((await router.call(manager(), "list_agents", {})).text).toMatch(/a worker in this flow[\s\S]*- code: grok/u);
    expect((await pass()).text).toContain("Task 2 was started in the background by grok");
    expect(launch.mock.calls[1]?.[0].token).toBeUndefined();
    expect(router.snapshot()).toMatchObject([{ children: 1 }, { parentId: "1", rootId: "1", from: "background:1", delegate: false, state: "working" }]);
    end(1, { report: "part done" });
    expect((await router.call(manager(), "wait_for_result", { id: "2" })).text).toContain("part done");
  });

  it("is never the lead, even with the lead's source, and cannot make managers", async () => {
    await hire();
    const posing = manager("1", "claude-desktop");
    expect((await router.call(posing, "list_agents", {})).text).toContain("a worker in this flow");
    expect(router.screen(posing)).toBeNull();
    expect((await pass({ delegate: true })).text).toContain("Only the lead");
    routing = team({ delegate: true });
    expect((await pass({ delegate: true }, posing)).text).toContain("Only the lead");
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("uses only background pools, inside its own folder", async () => {
    await hire();
    routing = team({ background: false });
    sessions = [lead, { ...lead, id: "grok:1", source: "grok" }];
    expect((await pass()).text).toContain("only to pools that work in the background");
    routing = team();
    expect((await pass({ folder: "C:/work/other" })).text).toContain("Give the full path");
    expect((await pass({ folder: `${FOLDER}/api` })).error).toBe(false);
  });

  it("needs a delegating task that still runs", async () => {
    await send({ kind: "team" });
    expect((await pass()).error).toBe(true);
    end(0);
    await hire();
    routing = team({}, { delegate: false });
    expect((await pass({}, manager("2"))).error).toBe(true);
    routing = team();
    end(1);
    expect((await pass({}, manager("2"))).error).toBe(true);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it("starts a plain check without asking, like the lead", async () => {
    await hire();
    expect((await pass({ check: "npm test" })).error).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([["lead", "npm install left-pad"], ["user", "npm test"]])("asks the user when the decider is %s and the check is %s", async (decider, check) => {
    routing = team({ decider });
    await hire();
    await pass({ check });
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ id: "background:1" }),
      expect.objectContaining({ detail: expect.stringContaining("background agent of task 1"), remembers: true }),
      expect.anything(),
    );
    end(1);
    routing = team({ ask: true });
    confirm.mockResolvedValueOnce("deny");
    expect((await pass()).text).toContain("did not approve");
    expect(router.snapshot()).toMatchObject([{ children: 1 }, {}]);
  });

  it("says in the lead's approval that the task may pass work on", async () => {
    routing = team({}, { ask: true });
    await hire();
    expect(confirm.mock.calls[0]?.[1].detail).toContain("may pass work on to other agents");
  });

  it("has a waiting approval withdrawn when its task ends", async () => {
    await hire();
    routing = team({ ask: true });
    let withdrawn = false;
    confirm.mockImplementationOnce((...[, , signal]: Parameters<RouterOptions["confirm"]>) =>
      new Promise((resolve) => {
        signal?.addEventListener("abort", () => {
          withdrawn = true;
          resolve("expired");
        });
      }),
    );
    const sent = pass();
    router.cancel("1");
    expect(await sent).toEqual({ text: expect.stringContaining("no longer running"), error: true });
    expect(withdrawn).toBe(true);
    expect(router.snapshot()).toHaveLength(1);
  });

  it("checks again after an approval, so two sends at once cannot take the same place", async () => {
    await hire();
    routing = team({ ask: true, providers: ["grok"] });
    const answers: ((answer: Answer) => void)[] = [];
    confirm.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const sent = [pass(), pass()];
    expect(answers).toHaveLength(2);
    answers.forEach((answer) => answer("allow"));
    expect((await Promise.all(sent)).map(({ error }) => error)).toEqual([false, true]);
    expect(router.snapshot()).toMatchObject([{ children: 1 }, { state: "working" }]);
  });

  it("starts at most 16 parts of one task, finished ones included", async () => {
    await hire();
    await passMany(15);
    routing = team({ ask: true });
    const sent = await Promise.all([pass(), pass()]);
    expect(sent.map(({ error }) => error)).toEqual([false, true]);
    expect(sent[1]?.text).toContain("16");
    expect(task("1")?.children).toBe(16);
  });

  it("has at most 8 open parts", async () => {
    turbo = true;
    await hire();
    const sent = await Promise.all(Array.from({ length: 9 }, () => pass()));
    expect(sent.map(({ error }) => error)).toEqual([...Array.from({ length: 8 }, () => false), true]);
    expect(task("1")?.children).toBe(8);
  });

  it("never waits in a queue: no free agent means no task and no budget spent", async () => {
    await hire();
    await pass();
    await pass();
    expect(await pass()).toEqual({ text: expect.stringContaining("try later or do the work yourself"), error: true });
    expect(states()).toEqual(["working", "working", "working"]);
    expect(task("1")?.children).toBe(2);
  });

  it("counts its own client as busy, so a tree of one client is refused", async () => {
    routing = team({ providers: ["claude-desktop"] }, { providers: ["claude-cli"] });
    await hire();
    expect((await pass({}, manager("1", "claude-cli"))).text).toContain("try later");
    expect(states()).toEqual(["working"]);
  });

  it("does not let two trees block each other", async () => {
    routing = team({ providers: ["grok"] }, { providers: ["codex", "claude-cli"] });
    await hire();
    await hire();
    expect((await pass()).error).toBe(false);
    expect((await pass({}, manager("2", "claude-cli"))).text).toContain("try later");
    end(2);
    expect((await pass({}, manager("2", "claude-cli"))).error).toBe(false);
    end(3);
    end(0);
    end(1);
    expect(states()).toEqual(["done", "done", "done", "done"]);
  });

  it.each([
    ["finishes", () => end(0)],
    ["fails", () => end(0, { failure: "timeout" })],
    ["moves to another agent", () => end(0, { failure: "limit" })],
    ["is cancelled", () => router.cancel("1")],
    ["loses the lead's session", () => leave()],
    ["ends with the app", () => router.stopAll()],
  ])("stops its open parts when its task %s, and nothing brings them back", async (_name, finish) => {
    const stops: string[] = [];
    launch.mockImplementation((job) => () => stops.push(job.id));
    routing = team({}, { providers: ["codex", "opencode"] });
    await hire();
    await pass();
    finish();
    expect(stops).toContain("2");
    const launched = launch.mock.calls.length;
    end(1, { failure: "agent" });
    expect(launch).toHaveBeenCalledTimes(launched);
    expect(task("2")?.state).not.toBe("queued");
  });

  it.each(["lead", "grok"])("keeps a finished change of a part when its task is cancelled (decider %s)", async (decider) => {
    routing = team({ providers: ["claude-cli"], decider });
    await hire();
    await pass({ check: "npm run known" });
    end(1, { place: "C:/runs/a" });
    router.cancel("1");
    expect(task("2")).toMatchObject({ state: "done", decision: "wait", place: "C:/runs/a" });
  });

  it("ignores a stopped judge that answers after its change was sent back", async () => {
    const stops: string[] = [];
    launch.mockImplementation((job) => () => stops.push(job.id));
    routing = team({ providers: ["claude-cli"], decider: "grok" });
    await hire();
    await pass({ check: "npm run known" });
    end(1, { place: "C:/runs/a" });
    expect(launch.mock.calls[2]?.[0]).toMatchObject({ judges: true, client: "grok" });
    router.cancel("1");
    await decide("redo", "again", "2");
    end(2, { failure: "agent" });
    stops.length = 0;
    router.cancel("2");
    expect(stops).toEqual(["2"]);
  });

  it("keeps the next judge busy when a stopped one answers late", async () => {
    routing = team({ providers: ["claude-cli"], decider: "grok" }, { providers: ["codex", "grok"] });
    await hire();
    await pass({ check: "npm run known" });
    end(1, { place: "C:/runs/a" });
    router.cancel("1");
    await decide("redo", "again", "2");
    end(3, { place: "C:/runs/a" });
    expect(launch.mock.calls[4]?.[0]).toMatchObject({ judges: true, client: "grok" });
    end(2, { failure: "agent" });
    await send({ kind: "team", to: "grok" });
    expect(launch).toHaveBeenCalledTimes(5);
    expect(task("3")?.state).toBe("queued");
  });

  it("moves a failed part to a free agent at once, or ends it", async () => {
    const queued: boolean[] = [];
    router = open(undefined, () => queued.push(router?.snapshot().some(({ parentId, state }) => parentId !== null && state === "queued")));
    await hire();
    await pass();
    end(1, { failure: "limit" });
    expect(task("2")).toMatchObject({ state: "working", toSource: "claude-cli" });
    end(2);
    await pass();
    await pass();
    end(3, { failure: "limit" });
    expect(task("3")).toMatchObject({ state: "failed", failure: "limit", result: expect.stringContaining("No agent is free") });
    expect(queued).not.toContain(true);
  });

  it("leaves the decision about a part to the lead of the root task", async () => {
    await hire();
    await pass({ check: "npm run known" });
    end(1, { place: "C:/runs/a" });
    expect((await router.call(manager(), "wait_for_result", { id: "2" })).text).toContain("You cannot accept or reject it");
    expect((await decide("accept", "", "2")).error).toBe(false);
    expect(settle).toHaveBeenCalledWith(FOLDER, "C:/runs/a", "accept", undefined);
  });

  it("shows the lead the changes of the parts and lets only its sender decide", async () => {
    await hire();
    await pass({ check: "npm run known" });
    end(1, { place: "C:/runs/a" });
    expect((await router.call(manager(), "decide_change", { id: "2", verdict: "accept" })).error).toBe(true);
    expect((await router.call({ ...lead, id: "claude-desktop:2" }, "decide_change", { id: "2", verdict: "accept" })).error).toBe(true);
    end(0);
    expect(await read()).toContain("- task 2 · grok · done · change waits for a decision");
    expect(await read("2")).toContain("call decide_change with id 2");
  });

  it("sends a part back only to a free agent, else keeps the change waiting", async () => {
    routing = team({ providers: ["grok"] });
    await hire();
    await pass({ check: "npm run known" });
    end(1, { place: "C:/runs/a" });
    end(0);
    await send({ to: "grok" });
    expect((await decide("redo", "again", "2")).text).toContain("No agent is free");
    expect(task("2")).toMatchObject({ state: "done", decision: "wait", rounds: 0 });
    end(2);
    expect((await decide("redo", "again", "2")).error).toBe(false);
    expect(task("2")).toMatchObject({ state: "working", rounds: 1 });
    leave(() => expect(task("2")?.state).toBe("working"));
    expect(task("2")?.state).toBe("failed");
  });

  it("asks a pool's deciding agent only when it can start at once", async () => {
    routing = team({ providers: ["claude-cli", "grok"], decider: "grok" });
    await hire();
    await send({ to: "grok" });
    await pass({ check: "npm run known" });
    end(2, { place: "C:/runs/a" });
    expect(launch).toHaveBeenCalledTimes(3);
    expect(task("3")).toMatchObject({ state: "done", decision: "wait" });
  });

  it("marks open parts like any task after a restart", async () => {
    await hire();
    await pass();
    router = open(JSON.parse(JSON.stringify(router.saved())));
    expect(router.snapshot().map(({ state, failure }) => [state, failure])).toEqual([["failed", "restart"], ["failed", "restart"]]);
  });
});

describe("the root of a family", () => {
  it("is not dropped while its parts are open or wait for a decision", () => {
    const base = { fromSource: "claude-desktop", toSource: "codex", state: "done", returned: true };
    const others = Array.from({ length: 40 }, (_, at) => ({ ...base, id: String(at + 10) }));
    const kept = (child: object) => trimmed(parseTasks([{ ...base, id: "1" }, { ...base, id: "2", parentId: "1", rootId: "1", ...child }, ...others]), now);
    const ids = (tasks: readonly RouterTask[]) => tasks.map(({ id }) => id);
    expect(ids(kept({ state: "working" }))).toContain("1");
    expect(ids(kept({ decision: "wait" }))).toContain("1");
    expect(ids(kept({}))).not.toContain("1");
  });
});

describe("a manager's say about its parts", () => {
  const team = (code: object = {}, hire: object = {}): Routing =>
    parseRouting({
      active: "f",
      flows: [{
        id: "f",
        main: "claude-desktop",
        pools: [
          { name: "team", providers: ["codex"], ask: false, background: true, delegate: true, ...hire },
          { name: "code", providers: ["grok", "claude-cli"], pick: "order", ask: false, background: true, ...code },
        ],
      }],
    });
  const manager = (id = "1"): Session => ({ ...lead, id: `background:${id}`, source: "codex" });
  const hire = () => send({ kind: "team", delegate: true });
  const pass = (extra: object = {}) => router.call(manager(), "send_task", { kind: "code", task: "Part", ...extra });
  const say = (verdict: string, notes = "", id = "2", from = manager()) => router.call(from, "decide_change", { id, verdict, notes });
  const hear = async (id = "2") => (await router.call(manager(), "wait_for_result", { id })).text;
  const part = async () => {
    await hire();
    await pass({ check: "npm test" });
    end(1, { place: "C:/runs/a" });
  };

  beforeEach(() => {
    routing = team();
  });

  it("can send a change back, at most twice, and nothing else", async () => {
    await part();
    const heard = await hear();
    expect(heard).toContain("verdict redo and notes, or leave it to the lead");
    expect(heard).toContain("Read it with read_change and id 2");
    expect((await router.call(manager(), "read_change", { id: "2" })).text).toContain("M cart.txt");
    const refused = { text: expect.stringContaining("The lead decides"), error: true };
    expect(await Promise.all([say("accept"), say("reject")])).toEqual([refused, refused]);
    expect((await say("redo")).text).toContain("Give notes");
    expect((await say("redo", "again")).error).toBe(false);
    expect(launch.mock.calls[2]?.[0]).toMatchObject({ notes: "again" });
    end(2, { place: "C:/runs/a" });
    await say("redo", "once more");
    end(3, { place: "C:/runs/a" });
    expect((await say("redo", "third")).text).toContain("sent back 2 times. Leave it to the lead.");
    expect(settle).not.toHaveBeenCalled();
    expect((await router.call(manager(), "finish_task", { report: "x" })).error).toBe(true);
    expect((await router.call(manager(), "rate_task", { id: "2" })).error).toBe(true);
    expect((await router.call(manager(), "wait_for_task", {})).error).toBe(true);
  });

  it.each(["check", "check-not-run"] as const)("cannot override %s of its own part, while the lead can", async (failure) => {
    await hire();
    await pass({ check: "npm test" });
    end(1, { place: "C:/runs/a", failure });
    const force = (from: Session) => router.call(from, "decide_change", { id: "2", verdict: "accept", override: "It works for me" });
    expect(await force(manager())).toEqual({ text: expect.stringContaining("The lead decides"), error: true });
    expect(await force(manager("2"))).toMatchObject({ error: true });
    expect(await hear()).not.toContain("override");
    expect(settle).not.toHaveBeenCalled();
    expect(router.snapshot()[1]).toMatchObject({ decision: "wait", failure });
    end(0);
    expect((await force(lead)).error).toBe(false);
    expect(await read()).toContain(`- task 2 · grok · failed (${failure}) · change accepted without a passing check`);
  });

  it("speaks only of its own parts, only while it runs, and never for the user", async () => {
    await part();
    await hire();
    expect((await say("redo", "x", "2", manager("3"))).error).toBe(true);
    routing = team({ decider: "user" });
    expect((await say("redo", "x")).text).toContain("The user decides");
    routing = team();
    end(0);
    expect((await say("redo", "x")).error).toBe(true);
    expect(launch).toHaveBeenCalledTimes(3);
  });

  it("is summed up for the lead, one line a part, with what the manager did not read", async () => {
    await part();
    await hear();
    await pass();
    end(2, { report: "found it" });
    await pass();
    end(0);
    const text = await read();
    expect(text).toContain("- task 2 · grok · done · change waits for a decision\n");
    expect(text).toContain("- task 3 · grok · done · report not read by the manager");
    expect(text).toContain("- task 4 · grok · failed (closed) · report not read by the manager");
    expect(text).not.toContain("found it");
    expect(await read("3")).toContain("found it");
    expect(await read()).toContain("- task 3 · grok · done · report not read by the manager");
  });

  it("does not count as read what reaches a manager that has ended", async () => {
    await hire();
    await pass();
    const waiting = hear();
    end(0);
    await waiting;
    expect(await read()).toContain("- task 2 · grok · failed (closed) · report not read by the manager");
  });

  it("keeps the parts of an unread root for its summary", () => {
    const base = { fromSource: "claude-desktop", toSource: "codex", state: "done", returned: true };
    const others = Array.from({ length: 40 }, (_, at) => ({ ...base, id: String(at + 10) }));
    const saved = [{ ...base, id: "1", returned: false, endedAt: now }, { ...base, id: "2", parentId: "1", rootId: "1" }, ...others];
    expect(trimmed(parseTasks(saved), now).map(({ id }) => id)).toContain("2");
  });

  it("is given only to agents that can pass work on", async () => {
    runners = {};
    expect(await hire()).toEqual({ text: expect.stringContaining("built-in command"), error: true });
    expect(launch).not.toHaveBeenCalled();
    routing = team({}, { providers: ["codex", "grok", "claude-cli"], pick: "order" });
    await hire();
    expect(clients()).toEqual(["claude"]);
    end(0, { failure: "agent" });
    expect(clients()).toEqual(["claude"]);
    runners = { grok: OWN };
    await hire();
    expect(clients()).toEqual(["claude", "grok"]);
    end(1, { failure: "agent" });
    expect(clients()).toEqual(["claude", "grok", "claude"]);
    await send({ kind: "team", to: "codex" });
    expect(clients().at(-1)).toBe("codex");
  });
});

describe("a part of a manager, after the settings or its folder change", () => {
  const team = (code: object = {}, hire: object = {}, rest: object = {}): Routing => {
    const pools = [
      { name: "team", providers: ["codex"], ask: false, background: true, delegate: true, ...hire },
      { name: "code", providers: ["grok"], ask: true, background: true, ...code },
    ];
    return parseRouting({ active: "f", flows: [{ id: "f", main: "claude-desktop", pools }, { id: "g", main: "claude-desktop", pools }], ...rest });
  };
  const WORK = "C:/runs/manager";
  const manager = { ...lead, id: "background:1", source: "codex", workdir: WORK } as const;
  const hire = () => send({ kind: "team", delegate: true });
  const pass = (extra: object = {}) => router.call(manager, "send_task", { kind: "code", task: "Review", ...extra });

  beforeEach(() => {
    routing = team({ ask: false });
  });

  it("reads the manager's folder, unless it has a check or output", async () => {
    await hire();
    await pass();
    expect(launch.mock.calls[1]?.[0].cwd).toBe(WORK);
    expect(router.snapshot()[1]).toMatchObject({ cwd: FOLDER, workdir: WORK });
    end(1);
    await pass({ folder: `${FOLDER}/api` });
    expect(launch.mock.calls[2]?.[0].cwd).toBe(`${WORK}/api`);
    end(2);
    await pass({ check: "npm run known" });
    expect(launch.mock.calls[3]?.[0].cwd).toBe(FOLDER);
    end(3);
    await pass({ output: "var/out" });
    expect(launch.mock.calls[4]?.[0].cwd).toBe(FOLDER);
  });

  it("fails clearly when that folder is gone, at the start and on takeover", async () => {
    routing = team({ ask: false, providers: ["grok", "claude-cli"], pick: "order" });
    await hire();
    await pass();
    realPath.mockImplementation((path) => (path === WORK ? null : path));
    end(1, { failure: "agent" });
    expect(router.snapshot()[1]).toMatchObject({ state: "failed", failure: "setup", result: expect.stringContaining("folder") });
    expect((await pass()).text).toContain("folder");
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the agent is paused", () => team({}, {}, { paused: ["grok"] })],
    ["the agent left the pool", () => team({ providers: ["claude-cli"] })],
    ["the pool is gone", () => team({ name: "other" })],
    ["the flow was switched", () => team({}, {}, { active: "g" })],
    ["delegation was turned off", () => team({}, { delegate: false })],
  ])("does not start after an approval when %s", async (_name, change) => {
    routing = team();
    await hire();
    confirm.mockImplementationOnce(() => {
      routing = change();
      return Promise.resolve("allow");
    });
    expect((await pass({ to: "grok" })).error).toBe(true);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(router.snapshot()).toMatchObject([{ children: 0 }]);
  });

  it("does not take the lead's task into a flow switched during the approval", async () => {
    routing = team();
    confirm.mockImplementationOnce(() => {
      routing = team({}, {}, { active: "g" });
      return Promise.resolve("allow");
    });
    expect((await send()).text).toContain("flow changed");
    expect(launch).not.toHaveBeenCalled();
  });
});

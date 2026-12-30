import { beforeEach, describe, expect, it, vi } from "vitest";
import { isOld, OLD_AFTER_DAYS, SAVED_LIMIT } from "./backlog.ts";
import { parseRouting, type Routing } from "./flow.ts";
import type { Answer } from "./history.ts";
import { TEXT_LIMIT } from "./ledger.ts";
import { currentLimits, READING_FOR_MS, type Reading } from "./limits.ts";
import { Router, type Request, type RouterOptions } from "./router.ts";
import type { JobResult } from "./runners.ts";
import type { Client, Session } from "./types.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FOLDER = "/work/shop";
const lead: Session = {
  id: "claude-desktop:1", source: "claude-desktop", cwd: FOLDER, state: "working", tasks: [], whips: 0, armed: false, lastSeen: 1, transcript: "", quietMinutes: 0,
};
const confirm = vi.fn<(session: Session, request: Request) => Promise<Answer>>();
const launch = vi.fn<RouterOptions["launch"]>();
let routing: Routing;
let readings: Partial<Record<Client, Reading>>;
let sessions: Session[];
let gone: Set<string>;
let known: Set<string>;
let scope: string;
let roles: Map<string, () => string>;
let turbo: boolean;
let links: Map<string, string>;
let repos: Map<string, string>;
let canStore: boolean;
let disk: unknown;
let now: number;
let router: Router;

const flow = (pool: object = {}, extra: object = {}): Routing =>
  parseRouting({
    active: "f",
    expiringHours: 12,
    flows: [{ id: "f", main: "claude-desktop", pools: [{ name: "code", providers: ["codex", "grok"], pick: "order", ask: false, background: true, ...pool }] }],
    ...extra,
  });
const week = (remaining: number, resetsIn: number, session = 100): Reading => ({
  remaining: Math.min(remaining, session),
  at: now,
  windows: [
    { label: "session", remaining: session, resetsAt: now + HOUR },
    { label: "week", remaining, resetsAt: now + resetsIn },
  ],
});
const open = (saved?: unknown) =>
  new Router({
    routing: () => routing,
    turbo: () => turbo,
    limits: () => currentLimits(readings, {}, now),
    sessions: () => sessions,
    repoOf: (path) => repos.get(path) ?? null,
    findCommit: (_folder, commit) => Promise.resolve(commit),
    inScope: ({ cwd }) => cwd.startsWith(scope),
    realPath: (path) => (gone.has(path) ? null : (links.get(path) ?? path)),
    confirm,
    isKnownCheck: (_folder, check) => known.has(check),
    rememberCheck: (_folder, check) => known.add(check),
    canLaunch: (client) => client !== "opencode",
    launch,
    readChange: () => Promise.resolve({ seal: "s", text: "" }),
    settle: () => Promise.resolve("done"),
    onChange: () => {
      disk = canStore ? JSON.parse(JSON.stringify(router.saved())) : disk;
    },
    isStored: () => canStore,
    waitMs: () => 20,
    now: () => now,
    saved,
    roles: () => roles,
    hash: (text) => `hash of ${text}`,
  });
const send = (extra: object = {}, session: Session = lead) => router.call(session, "send_task", { kind: "code", task: "Tidy the cart", ...extra });
const save = (extra: object = {}) => send({ later: true, ...extra });
const read = (id = "1", session = lead) => router.call(session, "wait_for_result", { id });
const end = (call: number, extra: Partial<JobResult> = {}) =>
  launch.mock.calls[call]?.[1]({ failure: null, stopReason: null, report: "tidied", tokens: null, place: "", ...extra });
const started = () => launch.mock.calls.map(([job]) => [job.id, job.client]);
const saved = () => router.later().map(({ id }) => id);
const holds = () => router.later().map(({ hold }) => hold);
const shown = () => {
  const hold = holds().at(-1);
  return hold?.kind === "consent" ? hold.request : undefined;
};
const restart = () => {
  router = open(JSON.parse(JSON.stringify(router.saved())));
  router.resume();
};

beforeEach(() => {
  now = 1_800_000_000_000;
  routing = flow();
  readings = { codex: week(80, 3 * DAY), grok: week(80, 5 * DAY) };
  sessions = [lead];
  gone = new Set();
  known = new Set();
  scope = "/work";
  roles = new Map();
  turbo = false;
  links = new Map();
  repos = new Map();
  canStore = true;
  disk = undefined;
  confirm.mockReset().mockResolvedValue("allow");
  launch.mockReset().mockReturnValue(() => {});
  router = open();
});

describe("saving a task for later", () => {
  it("starts nobody, gives the id and says so when the result is asked for", async () => {
    const answer = await save({ title: "Cart" });
    expect(answer).toEqual({ error: false, text: expect.stringMatching(/^Task 1 is saved for later and has not started\. .+within 12 h and at least 30%/u) });
    expect(await read()).toEqual(answer);
    expect(router.snapshot()).toEqual([]);
    expect(router.later()).toMatchObject([{ id: "1", title: "Cart", cwd: FOLDER, savedAt: now, hold: { kind: "early", at: now + 3 * DAY - 12 * HOUR } }]);
    expect(launch).not.toHaveBeenCalled();
  });

  it.each([
    ["a long task", { task: "a".repeat(TEXT_LIMIT + 1) }, "at most 6000 characters"],
    ["a long check", { check: "a".repeat(201) }, "at most 200 characters"],
    ["a folder elsewhere", { folder: "/home/me" }, "full path of a folder inside"],
    ["an unknown agent", { to: "claude-cli" }, "Nobody can take this"],
  ])("refuses %s as for any task", async (_name, extra, text) => {
    expect(await save(extra)).toEqual({ error: true, text: expect.stringContaining(text) });
    expect(saved()).toEqual([]);
  });

  it("is only for the lead and for background pools", async () => {
    routing = flow({ delegate: true, shared: true });
    await send({ to: "codex", delegate: true });
    const part = await send({ later: true }, { ...lead, id: "background:1", source: "codex" });
    expect(part).toEqual({ error: true, text: expect.stringContaining("Only the lead may save") });
    routing = flow({ background: false });
    expect(await save()).toEqual({ error: true, text: expect.stringContaining("only for pools that work in the background") });
    expect(saved()).toEqual([]);
  });

  it("asks for consent at once, says in it that the task starts later, and never asks again", async () => {
    routing = flow({ ask: true, decider: "user" });
    confirm.mockResolvedValueOnce("deny");
    expect((await save({ check: "npm test" })).error).toBe(true);
    expect(saved()).toEqual([]);
    await save({ check: "npm test" });
    expect(confirm.mock.lastCall?.[1].detail).toContain("saved for later. It starts without asking again");
    readings = { codex: week(80, HOUR) };
    router.dispatch();
    expect(started()).toEqual([["1", "codex"]]);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it.each([{ later: true }, {}])("is refused when its folder leads elsewhere after the user read the request: %j", async (extra) => {
    routing = flow({ ask: true });
    confirm.mockImplementationOnce(() => {
      links.set(FOLDER, "/work/other");
      return Promise.resolve("allow");
    });
    expect(await send({ check: "sudo make", ...extra })).toEqual({ error: true, text: expect.stringContaining("another place") });
    expect([saved(), router.snapshot(), started(), [...known]]).toEqual([[], [], [], []]);
  });

  it("is possible while every agent is out of its limit, and does not count as an open task", async () => {
    readings = { codex: week(0, 3 * DAY), grok: week(0, 3 * DAY) };
    await Promise.all(Array.from({ length: 10 }, () => save()));
    expect(saved()).toHaveLength(10);
    readings = {};
    expect((await send()).error).toBe(false);
  });

  it("takes at most 50, also when several wait for the approval at the same time", async () => {
    await Promise.all(Array.from({ length: SAVED_LIMIT - 1 }, () => save()));
    routing = flow({ ask: true });
    const last = await Promise.all([save(), save()]);
    expect(last.map(({ error }) => error)).toEqual([false, true]);
    expect((await save()).text).toContain("already 50 tasks saved for later");
    expect(saved()).toHaveLength(SAVED_LIMIT);
    router.removeSaved("1");
    expect((await save()).error).toBe(false);
  });

  it("is refused, and the task is not kept, when it cannot be stored", async () => {
    canStore = false;
    readings = { codex: week(80, HOUR) };
    expect(await save()).toEqual({ error: true, text: expect.stringContaining("was not saved for later") });
    expect([saved(), router.snapshot(), started()]).toEqual([[], [], []]);
    canStore = true;
    expect((await save()).text).toContain("was saved for later and codex started it");
  });

  it("says when the task could start at once", async () => {
    readings = { codex: week(80, HOUR) };
    expect((await save()).text).toContain("Task 1 was saved for later and codex started it at once");
    expect([saved(), started()]).toEqual([[], [["1", "codex"]]]);
  });
});

describe("the start of a saved task", () => {
  beforeEach(() => save());

  it("comes once the week of an agent resets within the hours, whoever leads the pool", () => {
    readings = { codex: week(100, 3 * DAY), grok: week(30, 12 * HOUR + 1) };
    router.dispatch();
    expect(started()).toEqual([]);
    readings = { codex: week(100, 3 * DAY), grok: week(30, 12 * HOUR) };
    router.dispatch();
    expect(started()).toEqual([["1", "grok"]]);
    expect(saved()).toEqual([]);
    expect(router.snapshot()).toMatchObject([{ id: "1", state: "working", toSource: "grok", sentAt: now }]);
  });

  it.each([
    ["29% is left", () => week(29, HOUR), {}, "low"],
    ["only the weekly reserve is left", () => week(40, HOUR), { weekReserve: { codex: 40 } }, "low"],
    ["the 5-hour limit is at the reserve", () => week(80, HOUR, 10), {}, "limit"],
    ["the setting is off", () => week(80, HOUR), { expiringHours: 0 }, "off"],
    ["the router is off", () => week(80, HOUR), { active: null }, "router-off"],
    ["the agent is paused", () => week(80, HOUR), { paused: ["codex"] }, "nobody"],
  ])("does not come when %s", (_name, reading, extra, kind) => {
    routing = flow({ providers: ["codex"] }, extra);
    readings = { codex: reading() };
    router.dispatch();
    expect(started()).toEqual([]);
    expect(holds()).toEqual([{ kind }]);
  });

  it("does not come from a stale reading, and does from a new one", () => {
    readings = { codex: week(80, 6 * HOUR) };
    now += READING_FOR_MS;
    router.dispatch();
    expect([started(), holds()]).toEqual([[], [{ kind: "unknown" }]]);
    readings = { codex: week(80, 6 * HOUR) };
    now += READING_FOR_MS - 1;
    router.dispatch();
    expect(started()).toEqual([["1", "codex"]]);
  });

  it("does not come from a reading from before the clock went back", () => {
    readings = { codex: week(80, 6 * HOUR) };
    now -= 2 * HOUR;
    router.dispatch();
    expect([started(), holds()]).toEqual([[], [{ kind: "unknown" }]]);
    readings = { codex: week(80, 6 * HOUR) };
    router.dispatch();
    expect(started()).toEqual([["1", "codex"]]);
  });

  it("does not come while its move cannot be stored, so a crash cannot start it twice", () => {
    readings = { codex: week(80, HOUR) };
    canStore = false;
    router.dispatch();
    router.startSaved("1");
    expect([started(), saved(), router.snapshot(), holds()]).toEqual([[], ["1"], [], [{ kind: "unsaved" }]]);
    canStore = true;
    router.dispatch();
    expect(started()).toEqual([["1", "codex"]]);
    router = open(disk);
    router.resume();
    expect([started().length, saved(), router.snapshot().map(({ state }) => state)]).toEqual([1, [], ["failed"]]);
  });

  it("does not come once a link leads its folder elsewhere, also within the allowed text of the path", () => {
    readings = { codex: week(80, HOUR) };
    links.set(FOLDER, "/secret");
    router.dispatch();
    router.startSaved("1");
    expect(started()).toEqual([]);
    expect(holds()).toMatchObject([{ kind: "consent", request: { detail: expect.stringContaining(`${FOLDER} → /secret`) } }]);
    links.clear();
    router.dispatch();
    expect(started()).toEqual([["1", "codex"]]);
  });

  it("does not come from the queue either when a link leads its folder elsewhere in the meantime", async () => {
    routing = flow({ providers: ["codex"] });
    await send();
    router.startSaved("1");
    links.set(FOLDER, "/secret");
    end(0);
    expect(started()).toEqual([["2", "codex"]]);
    expect(router.snapshot().find(({ id }) => id === "1")).toMatchObject({ state: "failed", failure: "setup", result: expect.stringContaining("another place") });
  });

  it("comes in a Git worktree outside the allowed folders while its repository is inside", async () => {
    router.removeSaved("1");
    const tree = "/trees/shop-fix";
    links.set(tree, "/disk/shop-fix");
    repos = new Map([tree, "/disk/shop-fix"].map((path) => [path, FOLDER]));
    await save({ folder: tree });
    readings = { codex: week(80, HOUR) };
    repos.clear();
    router.dispatch();
    expect([started(), holds()]).toMatchObject([[], [{ kind: "consent" }]]);
    repos.set(tree, FOLDER);
    router.dispatch();
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ id: "2", cwd: tree });
  });

  it("waits while its folder is gone and keeps the task", () => {
    gone.add(FOLDER);
    readings = { codex: week(80, HOUR) };
    router.dispatch();
    router.startSaved("1");
    expect([started(), holds()]).toEqual([[], [{ kind: "folder" }]]);
    gone.clear();
    router.dispatch();
    expect(started()).toEqual([["1", "codex"]]);
  });

  it("is one at a time per agent, in other folders and in Turbo too", async () => {
    turbo = true;
    await save({ folder: `${FOLDER}/api` });
    await save({ folder: "/work/shop/web" });
    readings = { codex: week(80, HOUR), grok: week(80, HOUR) };
    router.dispatch();
    expect(started()).toEqual([["1", "codex"], ["2", "grok"]]);
    expect(holds()).toEqual([{ kind: "busy" }]);
    end(1);
    expect(started().at(-1)).toEqual(["3", "grok"]);
    expect(saved()).toEqual([]);
  });

  it("leaves the place to other work when as many agents run as the mode allows", async () => {
    routing = flow({ providers: ["codex", "grok", "claude-cli"] });
    await Promise.all(["a", "b", "c", "d"].map((name) => send({ to: "claude-cli", folder: `${FOLDER}/${name}` })));
    readings = { codex: week(80, HOUR) };
    router.dispatch();
    expect(holds()).toEqual([{ kind: "busy" }]);
    end(0);
    expect(started().at(-1)).toEqual(["1", "codex"]);
  });

  it("waits for the user when the settings became stricter since the task was saved", async () => {
    await save({ check: "sudo make" });
    expect(saved()).toEqual(["1", "2"]);
    known.clear();
    readings = { codex: week(80, HOUR), grok: week(80, HOUR) };
    routing = flow({ ask: true });
    router.dispatch();
    expect(holds()).toMatchObject([{ kind: "consent" }, { kind: "consent" }]);
    routing = flow();
    scope = "/elsewhere";
    router.dispatch();
    expect(holds()).toMatchObject([{ kind: "consent" }, { kind: "consent" }]);
    scope = "/work";
    router.dispatch();
    expect([started(), holds()]).toMatchObject([[["1", "codex"]], [{ kind: "consent" }]]);
    router.startSaved("2", shown());
    expect(started()).toHaveLength(2);
  });

  it("takes a start by hand as consent only for the request that the user saw, and keeps the agents it named", async () => {
    router.removeSaved("1");
    roles.set("tester", () => "Be strict");
    await save({ role: "tester", check: "sudo make", share: ["var"] });
    known.clear();
    routing = flow({ ask: true, providers: ["codex"] });
    router.startSaved("2");
    expect(started()).toEqual([]);
    expect(shown()).toEqual({
      title: "→ codex (code)",
      detail: expect.stringMatching(/^Role: tester\nBe strict\n\nTidy the cart\n\n\$ sudo make\n\nshare: var\nFolder: \/work\/shop$/u),
      role: { name: "tester", text: "Be strict" },
    });
    const old = shown();
    routing = flow({ ask: true });
    router.startSaved("2", old);
    expect([started(), shown()]).toMatchObject([[], { title: "→ codex / grok (code)" }]);
    routing = flow({ ask: true, providers: ["codex"] });
    await send({ folder: `${FOLDER}/api` });
    router.startSaved("2", old);
    expect(router.snapshot().at(-1)).toMatchObject({ id: "2", state: "queued", approved: ["codex"] });
    routing = flow({ ask: true });
    end(0);
    expect(started()).toEqual([["3", "codex"], ["2", "codex"]]);
  });

  it("goes only to agents that the approval named", async () => {
    router.removeSaved("1");
    routing = flow({ ask: true, providers: ["codex"] });
    await save();
    routing = flow({ ask: true });
    readings = { codex: week(80, 3 * DAY), grok: week(80, HOUR) };
    router.dispatch();
    expect([started(), holds()]).toEqual([[], [{ kind: "early", at: now + 3 * DAY - 12 * HOUR }]]);
  });

  it("does not come with a role that changed, however often it is checked", async () => {
    roles.set("tester", () => "Be strict");
    router.removeSaved("1");
    await save({ role: "tester" });
    roles.set("tester", () => "Be kind");
    readings = { codex: week(80, HOUR) };
    router = open(JSON.parse(JSON.stringify(router.saved())));
    router.dispatch();
    router.dispatch();
    router.startSaved("2");
    expect([started(), holds()]).toEqual([[], [{ kind: "role" }]]);
    roles.set("tester", () => "Be strict");
    router.dispatch();
    expect(launch.mock.calls[0]?.[0].text).toBe("Be strict\n\nTidy the cart");
  });

  it("does not come when its pool is gone or passes work to open sessions", () => {
    readings = { codex: week(80, HOUR) };
    for (const pool of [{ name: "docs" }, { background: false }]) {
      routing = flow(pool);
      router.dispatch();
      expect([started(), holds()]).toEqual([[], [{ kind: "pool" }]]);
    }
  });
});

describe("a saved task started by hand", () => {
  beforeEach(async () => {
    routing = flow({}, { expiringHours: 0 });
    await save();
  });

  it("starts with the setting off and like any other task", async () => {
    expect((await read()).text).toContain("Only the user can start it");
    router.startSaved("1");
    expect([started(), saved()]).toEqual([[["1", "codex"]], []]);
    router.startSaved("1");
    expect(started()).toHaveLength(1);
  });

  it("stays saved and says why when its move cannot be stored", () => {
    canStore = false;
    router.startSaved("1");
    expect([started(), saved(), router.snapshot(), holds()]).toEqual([[], ["1"], [], [{ kind: "unsaved" }]]);
  });

  it("stays in the list when its removal cannot be stored, and goes when it can", () => {
    canStore = false;
    router.removeSaved("1");
    expect([saved(), holds()]).toEqual([["1"], [{ kind: "unsaved" }]]);
    canStore = true;
    router.removeSaved("1");
    expect(saved()).toEqual([]);
  });

  it("waits in the queue for a busy agent", async () => {
    routing = flow({ providers: ["codex"] }, { expiringHours: 0 });
    await send();
    router.startSaved("1");
    expect(router.snapshot().map(({ id, state }) => [id, state])).toEqual([["2", "working"], ["1", "queued"]]);
    end(0);
    expect(started().at(-1)).toEqual(["1", "codex"]);
  });

  it("waits while its agent works on another saved task, in Turbo and in another folder too", async () => {
    turbo = true;
    routing = flow({ providers: ["codex"] }, { expiringHours: 0 });
    await save({ folder: `${FOLDER}/api` });
    router.startSaved("1");
    router.startSaved("2");
    expect(started()).toEqual([["1", "codex"]]);
    end(0);
    expect(started()).toEqual([["1", "codex"], ["2", "codex"]]);
  });

  it("stays saved while nobody has limit left", () => {
    const empty = week(0, 3 * DAY);
    readings = { codex: empty, grok: empty };
    router.startSaved("1");
    expect([router.snapshot(), holds()]).toEqual([[], [{ kind: "spent" }]]);
  });

  it("can be removed", async () => {
    router.removeSaved("1");
    router.startSaved("1");
    expect([started(), saved()]).toEqual([[], []]);
    expect((await read()).text).toContain("no task with this id");
  });
});

describe("a restart", () => {
  it("keeps saved tasks and goes on with their numbers", async () => {
    await save();
    now += DAY;
    restart();
    expect(router.later()).toMatchObject([{ id: "1", savedAt: now - DAY }]);
    await save();
    expect(saved()).toEqual(["1", "2"]);
  });

  it("starts a task only once, after a crash and after a planned end", async () => {
    await save();
    await save();
    readings = { codex: week(80, HOUR) };
    router.dispatch();
    restart();
    expect(router.snapshot()).toMatchObject([{ id: "1", state: "failed", failure: "restart" }, { id: "2", state: "working" }]);
    expect(started()).toEqual([["1", "codex"], ["2", "codex"]]);
    router.stopAll();
    end(1, { failure: "closed" });
    restart();
    expect(started().map(([id]) => id)).toEqual(["1", "2", "2"]);
    expect([saved(), router.snapshot().map(({ id, state }) => [id, state])]).toEqual([[], [["1", "failed"], ["2", "working"]]]);
  });

  it("drops a saved copy of a task that has already started", async () => {
    await save();
    const before = router.saved();
    router.startSaved("1");
    router = open({ ...router.saved(), backlog: Object.entries(before).find(([name]) => name === "backlog")?.[1] });
    expect(saved()).toEqual([]);
  });

  it("does not start by itself before the limits have been read", async () => {
    await save();
    readings = {};
    restart();
    expect([started(), holds()]).toEqual([[], [{ kind: "unknown" }]]);
  });

  it.each([undefined, {}, { last: 3, tasks: [], history: {} }, { tasks: [], backlog: "x" }, { tasks: [], backlog: [null, { id: "9" }] }])("loads a file of an earlier version or a broken list: %j", (file) => {
    router = open(file);
    expect(router.later()).toEqual([]);
  });
});

describe("the result of a saved task", () => {
  beforeEach(async () => {
    await save();
    readings = { codex: week(80, HOUR) };
  });

  it("is offered to the session that saved it at the end of a turn", () => {
    router.dispatch();
    expect(router.onStop(lead, "", false)).toBeNull();
    end(0);
    expect(router.onStop(lead, "", false)).toContain("codex finished task 1");
    expect(router.onStop(lead, "", false)).toBeNull();
  });

  it("stays when that session has ended, before or after the start", () => {
    vi.useFakeTimers();
    try {
      const leave = () => {
        sessions = [];
        router.drop(lead.id);
        vi.advanceTimersByTime(HOUR);
      };
      leave();
      router.dispatch();
      leave();
      expect(router.snapshot()).toMatchObject([{ id: "1", state: "working" }]);
      end(0);
      expect(router.snapshot()).toMatchObject([{ id: "1", state: "done", result: "tidied", returned: false }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes to a new session of the lead that asks for it", async () => {
    const next = { ...lead, id: "claude-desktop:2" };
    sessions = [lead, next];
    expect((await read("1", next)).error).toBe(true);
    sessions = [next];
    expect((await read("1", next)).text).toContain("saved for later");
    router.dispatch();
    end(0);
    expect((await read("1", next)).text).toContain("codex finished task 1");
  });
});

it("marks a task as old after 60 days and still starts it", async () => {
  await save();
  now += OLD_AFTER_DAYS * DAY;
  expect(router.later().map((task) => isOld(task, now))).toEqual([false]);
  now += 1;
  expect(router.later().map((task) => isOld(task, now))).toEqual([true]);
  readings = { codex: week(80, HOUR) };
  router.dispatch();
  expect(started()).toEqual([["1", "codex"]]);
});

describe("a saved task with a command that prepares the worktree", () => {
  const given = { prepare: "npm ci", check: "npm test" };
  const soon = () => {
    readings = { codex: week(80, 2 * HOUR) };
  };

  beforeEach(() => {
    routing = flow({ decider: "user" });
  });

  it("keeps the command across a restart and starts with it", async () => {
    await save(given);
    restart();
    expect(launch).not.toHaveBeenCalled();
    soon();
    router.dispatch();
    expect(launch.mock.calls[0]?.[0]).toMatchObject(given);
  });

  it("does not start by itself once the prepare command is forgotten, and shows it before a start by hand", async () => {
    await save(given);
    known.delete("npm ci");
    soon();
    restart();
    router.dispatch();
    expect(launch).not.toHaveBeenCalled();
    expect(shown()?.detail).toContain("prepare: $ npm ci\n\n$ npm test");
    router.startSaved("1");
    expect(launch).not.toHaveBeenCalled();
    router.startSaved("1", shown());
    expect(launch.mock.calls[0]?.[0]).toMatchObject(given);
  });

  it("says in the consent why a forgotten prepare command needs one", async () => {
    routing = flow();
    await save({ ...given, prepare: "npm install left-pad" });
    known.clear();
    router.dispatch();
    expect(shown()?.detail).toContain('The prepare command needs approval because "left-pad" can install');
  });

  it("asks one question for both commands and remembers neither when the folder changed meanwhile", async () => {
    confirm.mockImplementationOnce(() => {
      links.set(FOLDER, "/work/elsewhere");
      return Promise.resolve("allow");
    });
    expect(await save(given)).toEqual({ error: true, text: expect.stringContaining("now leads to another place") });
    expect(known.size).toBe(0);
    links.clear();
    await save(given);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect([...known]).toEqual(["npm test", "npm ci"]);
  });

  it("ends with the report when the command fails, and is not started again", async () => {
    soon();
    await save(given);
    end(0, { failure: "setup", report: "The worktree could not be prepared." });
    router.dispatch();
    restart();
    router.dispatch();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(saved()).toEqual([]);
    expect(router.snapshot()).toMatchObject([{ state: "failed", failure: "setup", prepare: "npm ci" }]);
    expect((await read()).text).toContain("The worktree could not be prepared.");
  });
});

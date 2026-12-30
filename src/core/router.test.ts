import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeTiers, parseRouting, pickChoice, suggestFlow, type Routing } from "./flow.ts";
import { TEXT_LIMIT } from "./ledger.ts";
import { currentLimits, typedReading, type Reading } from "./limits.ts";
import type { Answer } from "./history.ts";
import { Router, type Caller, type Request, type RouterOptions } from "./router.ts";
import type { JobResult } from "./runners.ts";
import type { Client, Session, Source } from "./types.ts";

const FOLDER = "C:/work/shop";
const ADOPTION_MS = 10 * 60_000;
const person = (source: Source, cwd = FOLDER, id = `${source}:1`): Session => ({
  id, source, cwd, state: "working", tasks: [], whips: 0, armed: false, lastSeen: 1, transcript: "", quietMinutes: 0,
});
const lead = person("claude-desktop");
const codex = person("codex");
const grok = person("grok");
const pool = (extra: object = {}) => ({ id: "t", name: "tests", providers: ["codex", "grok"], ask: false, shared: true, decider: "user", ...extra });
const using = (extra: object = {}, rest: object = {}) =>
  parseRouting({ flows: [{ id: "f", name: "Team", main: "claude-desktop", pools: [pool(extra)] }], active: "f", ...rest });
const left = (remaining: number): Reading => typedReading(remaining, Date.now());
const confirm = vi.fn<(session: Session, request: Request) => Promise<Answer | "nobody" | "withdrawn">>();
const ended = (report: string, failure: JobResult["failure"] = null): JobResult => ({ failure, stopReason: null, report, tokens: null, place: "" });
const stop = vi.fn<() => void>();
const launch = vi.fn<RouterOptions["launch"]>();
let routing: Routing;
let readings: Partial<Record<Client, Reading>>;
let sessions: Session[];
let router: Router;

const send = (from: Session, extra: object = {}) =>
  router.call(from, "send_task", { kind: "Tests", task: "Test the cart", ...extra });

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

const options = (): RouterOptions => ({
  routing: () => routing,
  limits: () => currentLimits(readings, routing.typed, Date.now()),
  sessions: () => sessions,
  inScope: ({ cwd }) => cwd !== "C:/secret",
  realPath: (path) => (path.endsWith("/link") ? "C:/private" : path.endsWith("/gone") ? null : path),
  repoOf: (folder) => (folder.startsWith("D:/trees/") ? `${FOLDER}${folder.endsWith("other") ? "/../other" : ""}` : null),
  findCommit: (_folder, commit) => Promise.resolve(commit),
  confirm,
  onChange: vi.fn<() => void>(),
  canLaunch: (client) => client !== "opencode",
  launch,
  waitMs: () => 30,
  isKnownCheck: () => false,
  rememberCheck: vi.fn<RouterOptions["rememberCheck"]>(),
  readChange: vi.fn<RouterOptions["readChange"]>(), settle: vi.fn<RouterOptions["settle"]>(),
  now: Date.now,
});

beforeEach(() => {
  routing = using();
  readings = {};
  sessions = [lead, codex, grok];
  confirm.mockReset().mockResolvedValue("allow");
  stop.mockReset();
  launch.mockReset().mockReturnValue(stop);
  router = new Router(options());
});

describe("task titles", () => {
  it("keeps the title of a task after a restart and still loads a task saved without one", async () => {
    await send(lead, { title: "  Cart prices " });
    const { tasks, ...rest } = router.saved() as { tasks: readonly object[] };
    const { title: _title, ...old } = tasks[0] as { title: string };
    const again = new Router({ ...options(), saved: { ...rest, tasks: [...tasks, { ...old, id: "2" }] } });
    expect(again.snapshot().map(({ id, title, brief }) => [id, title, brief])).toEqual([
      ["1", "Cart prices", "Test the cart"],
      ["2", undefined, "Test the cart"],
    ]);
  });

  it.each([["a second line", "Cart\nprices"], ["81 characters", "a".repeat(81)]])("refuses a title with %s and sends nothing", async (_name, title) => {
    expect(await send(lead, { title })).toEqual({ error: true, text: "Give a title in one line of at most 80 characters." });
    expect(router.snapshot()).toEqual([]);
    expect((await send(lead, { title: "a".repeat(80) })).error).toBe(false);
  });
});

describe("roles and task ratings", () => {
  const roles = () => new Map([["example-role", () => "Example instructions\n"], ["example-2", () => "Other instructions"]]);

  it("lists roles last and puts the selected instructions before the task in an open session", async () => {
    router = new Router({ ...options(), roles });
    expect((await router.call(lead, "list_agents", {})).text.split("\n").at(-1)).toBe("Available roles: example-2, example-role");
    await send(lead, { role: "example-role" });
    expect((await router.call(codex, "wait_for_task", {})).text).toContain("Example instructions\n\nTest the cart");
    expect(JSON.stringify(router.saved())).not.toContain("Example instructions");
    expect(new Router({ ...options(), saved: router.saved() }).snapshot()[0]?.role).toBe("example-role");
  });

  it("keeps the same instructions when another background agent takes over after a limit", async () => {
    routing = using({ background: true });
    router = new Router({ ...options(), roles });
    await send(lead, { role: "example-role" });
    launch.mock.calls[0]?.[1](ended("Limit", "limit"));
    expect(launch.mock.calls.map(([job]) => [job.client, job.text])).toEqual([
      ["codex", "Example instructions\n\nTest the cart"],
      ["grok", "Example instructions\n\nTest the cart"],
    ]);
  });

  it("starts a queued task with the original instructions when its role is deleted while the agent is busy", async () => {
    routing = using({ background: true, providers: ["codex"] });
    const available = roles();
    router = new Router({ ...options(), roles: () => available });
    await send(lead);
    await send(lead, { role: "example-role", task: "Check prices" });
    expect(router.snapshot()[1]).toMatchObject({ state: "queued", role: "example-role" });
    available.delete("example-role");
    launch.mock.calls[0]?.[1](ended("Done"));
    expect(launch.mock.calls[1]?.[0]).toMatchObject({ client: "codex", text: "Example instructions\n\nCheck prices" });
  });

  it("keeps a change pending when its role is missing after restart and retries with the restored instructions", async () => {
    routing = using({ background: true, decider: "lead" });
    const available = roles();
    const configured = { ...options(), roles: () => available };
    router = new Router(configured);
    await send(lead, { role: "example-role", check: "npm test" });
    launch.mock.calls[0]?.[1]({ ...ended("Done"), place: "C:/runs/cart" });
    available.delete("example-role");
    router = new Router({ ...configured, saved: router.saved() });
    const redo = () => router.call(lead, "decide_change", { id: "1", verdict: "redo", notes: "Add prices" });
    expect(await redo()).toEqual({ error: true, text: "Unknown role. Available roles: example-2" });
    expect(router.snapshot()[0]).toMatchObject({ decision: "wait", rounds: 0, place: "C:/runs/cart" });
    available.set("example-role", () => "Restored instructions");
    await redo();
    expect(launch.mock.calls[1]?.[0]).toMatchObject({
      text: "Restored instructions\n\nTest the cart", place: "C:/runs/cart", notes: "Add prices",
    });
  });

  it("gives an open session the original instructions when the role is deleted before that session takes the task", async () => {
    const available = roles();
    router = new Router({ ...options(), roles: () => available });
    await send(lead, { role: "example-role" });
    available.delete("example-role");
    expect(router.onStop(codex, "", false)).toContain("\nExample instructions\n\nTest the cart");
  });

  it("sends a change back with the original instructions when the role is deleted after the task ran", async () => {
    routing = using({ background: true, decider: "lead" });
    const available = roles();
    router = new Router({ ...options(), roles: () => available });
    await send(lead, { role: "example-role", check: "npm test" });
    launch.mock.calls[0]?.[1]({ ...ended("Done"), place: "C:/runs/cart" });
    available.delete("example-role");
    expect((await router.call(lead, "decide_change", { id: "1", verdict: "redo", notes: "Add prices" })).error).toBe(false);
    expect(launch.mock.calls[1]?.[0]).toMatchObject({ text: "Example instructions\n\nTest the cart", notes: "Add prices" });
  });

  it.each([
    ["the role folder is no longer set", (): null => null, "rolesDir is not set. Available roles: none"],
    ["the role file cannot be read", () => new Map([["example-role", (): string => { throw new Error("gone"); }]]), "Cannot read role example-role. Available roles: example-role"],
    ["the role grew over its limit", () => new Map([["example-role", () => "a".repeat(20_001)]]), "Role example-role has 20001 characters, at most 20000 are allowed. Ask the user to shorten its file."],
  ] as const)("starts nobody and keeps the change for a decision when %s after a restart", async (_name, later, text) => {
    routing = using({ background: true, decider: "lead" });
    router = new Router({ ...options(), roles });
    await send(lead, { role: "example-role", check: "npm test" });
    launch.mock.calls[0]?.[1]({ ...ended("Done"), place: "C:/runs/cart" });
    router = new Router({ ...options(), roles: later, saved: router.saved() });
    expect(await router.call(lead, "decide_change", { id: "1", verdict: "redo", notes: "Add prices" })).toEqual({ error: true, text });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(router.snapshot()[0]).toMatchObject({ state: "done", decision: "wait", rounds: 0, place: "C:/runs/cart", earlier: text });
  });

  it("accepts a role of 20000 characters and refuses a longer one with its size, without sending the task", async () => {
    routing = using({ background: true });
    const texts = new Map([["fits", () => `${"a".repeat(20_000)}\n`], ["long", () => "a".repeat(20_001)]]);
    router = new Router({ ...options(), roles: () => texts });
    expect(await send(lead, { role: "long" })).toEqual({
      error: true, text: "Role long has 20001 characters, at most 20000 are allowed. Ask the user to shorten its file.",
    });
    expect(router.snapshot()).toEqual([]);
    expect((await send(lead, { role: "fits" })).error).toBe(false);
    expect(launch.mock.calls[0]?.[0].text).toBe(`${"a".repeat(20_000)}\n\nTest the cart`);
  });

  it("hands the approval the full role text next to the shortened one", async () => {
    routing = using({ background: true, ask: true });
    const instructions = `${"a".repeat(600)}${"b".repeat(50)}`;
    router = new Router({ ...options(), roles: () => new Map([["tester", () => `${instructions}\n`]]) });
    await send(lead, { role: "tester" });
    await send(lead);
    expect(confirm.mock.calls.map(([, request]) => request.role)).toEqual([{ name: "tester", text: instructions }, undefined]);
  });

  it("delivers instructions longer than a task may be in full without reducing the task allowance", async () => {
    routing = using({ background: true });
    const instructions = "Review the cart. ".repeat(400) + "Check prices last.";
    const task = "a".repeat(TEXT_LIMIT);
    router = new Router({ ...options(), roles: () => new Map([["tester", () => instructions]]) });
    expect(await send(lead, { role: "tester", task: task + "b" })).toEqual({
      error: true, text: "Give a task of at most 6000 characters. This one has 6001.",
    });
    await send(lead, { role: "tester", task });
    expect(launch.mock.calls[0]?.[0].text).toBe(`${instructions}\n\n${task}`);
  });

  it("shows the user the start of long role instructions, marked as cut, and still sends the agent all of them", async () => {
    routing = using({ background: true, ask: true });
    const instructions = `${"a".repeat(600)}${"b".repeat(50)}`;
    router = new Router({ ...options(), roles: () => new Map([["tester", () => instructions]]) });
    await send(lead, { role: "tester" });
    expect(confirm.mock.calls[0]?.[1].detail).toBe(`Role: tester\n${"a".repeat(600)}\n[+50]\n\nTest the cart`);
    expect(launch.mock.calls[0]?.[0].text).toBe(`${instructions}\n\nTest the cart`);
  });

  it("shows the user short role instructions whole and without a cut mark", async () => {
    routing = using({ background: true, ask: true });
    router = new Router({ ...options(), roles });
    await send(lead, { role: "example-role" });
    expect(confirm.mock.calls[0]?.[1].detail).toBe("Role: example-role\nExample instructions\n\nTest the cart");
  });

  it("omits unconfigured roles from discovery and refuses a role without a directory", async () => {
    expect((await router.call(lead, "list_agents", {})).text).not.toContain("Available roles:");
    expect(await send(lead, { role: "example-role" })).toEqual({ error: true, text: "rolesDir is not set. Available roles: none" });
    expect(router.snapshot()).toEqual([]);
  });

  it.each(["missing", "../example-role", "", "EXAMPLE", "example-role.md"])("refuses %j and tells the sender which names work", async (role) => {
    router = new Router({ ...options(), roles });
    expect(await send(lead, { role })).toEqual({ error: true, text: "Unknown role. Available roles: example-2, example-role" });
    expect(router.snapshot()).toEqual([]);
  });

  it("refuses the task when the role disappears before it can be read", async () => {
    router = new Router({ ...options(), roles: () => new Map([["example-role", () => { throw new Error("gone"); }]]) });
    expect(await send(lead, { role: "example-role" })).toEqual({
      error: true, text: "Cannot read role example-role. Available roles: example-role",
    });
    expect(router.snapshot()).toEqual([]);
  });

  it("restores the latest lead rating after restart and discards a superseded note", async () => {
    await send(lead);
    await router.call(codex, "wait_for_task", {});
    await router.call(codex, "finish_task", { report: "Done" });
    const rate = (args: object, from = lead) => router.call(from, "rate_task", { id: "1", ...args });
    const first = { outcome: "rework", cause: "input", note: "Example note" };
    await rate(first);
    router = new Router({ ...options(), saved: router.saved() });
    expect(router.snapshot()[0]?.rating).toEqual(first);
    const latest = { outcome: "accepted", cause: "none" };
    expect((await rate(latest, codex)).text).toContain("Only the lead");
    expect((await rate(latest, person(lead.source, FOLDER, "other"))).text).toContain("Only the lead");
    const invalid = [{ outcome: "bad" }, { cause: "bad" }, { note: 2 }];
    const replies = await Promise.all(invalid.map((fields) => rate({ ...latest, ...fields })));
    for (const reply of replies) {
      expect(reply.text).toContain("Give a valid outcome");
    }
    expect(router.snapshot()[0]?.rating).toEqual(first);
    await rate(latest);
    expect(new Router({ ...options(), saved: router.saved() }).snapshot()[0]).toMatchObject({ state: "done", result: "Done" });
    expect(new Router({ ...options(), saved: router.saved() }).snapshot()[0]?.rating).toEqual(latest);
  });
});

describe("subagents of the lead", () => {
  const background = () => using({ background: true });

  it("sends the work to a pool that can take it now", () => {
    routing = background();
    expect(router.screen(lead)).toContain("- tests: codex, grok");
    readings = { codex: left(5) };
    expect(router.screen(lead)).toContain("- tests: grok");
    routing = using();
    expect(router.screen(lead)).toContain("- tests: grok");
    expect(router.screen(lead)).toContain('"whipster:local: <why>"');
  });

  it("remembers why a subagent stayed local", () => {
    const onChange = vi.fn<() => void>();
    const local = new Router({ ...options(), onChange, now: () => 5 });
    local.keepLocal(lead, `needs the venv ${"x".repeat(400)}`);
    expect(local.past().kept).toEqual([{ at: 5, source: "claude-desktop", reason: expect.stringMatching(/^needs the venv x+/u) }]);
    expect(local.past().kept[0]?.reason.length).toBeLessThanOrEqual(300);
    expect(onChange).toHaveBeenCalled();
  });

  it("lets them start when the router is off, or the session is outside the flow", () => {
    routing = using({ background: true }, { active: null });
    expect(router.screen(lead)).toBeNull();
    routing = background();
    expect(router.screen(codex)).toBeNull();
    expect(router.screen(person("claude-desktop", "C:/secret"))).toBeNull();
  });

  it("lets them start when nobody can take the work", async () => {
    routing = using({ background: true, providers: ["opencode"] });
    expect(router.screen(lead)).toBeNull();
    routing = using({ background: true, providers: ["codex"] });
    await send(lead);
    expect(router.screen(lead)).toBeNull();
    routing = using({ providers: ["codex"] });
    sessions = [lead, { ...codex, state: "idle" }];
    expect(router.screen(lead)).toBeNull();
    sessions = [lead, { ...codex, cwd: `${FOLDER}/cart` }];
    expect(router.screen(lead)).toContain("codex");
    await send(lead);
    expect(router.screen(lead)).toBeNull();
  });

  it("lets them start after a refusal until the next prompt, but not after a careless call", async () => {
    routing = using({ background: true, ask: true });
    await send(lead, { kind: "nope" });
    await send(lead, { task: "" });
    expect(router.screen(lead)).not.toBeNull();
    confirm.mockResolvedValue("deny");
    await send(lead);
    expect(router.screen(lead)).toBeNull();
    router.renew(lead.id);
    expect(router.screen(lead)).not.toBeNull();
  });

  it("lets them start after a task that failed", async () => {
    routing = background();
    await send(lead);
    expect(router.screen(lead)).toContain("- tests: grok");
    launch.mock.calls[0]?.[1](ended("broken", "timeout"));
    expect(router.screen(lead)).toBeNull();
  });
});

describe("running tasks as a sign of life", () => {
  const holders = () => [lead, codex, grok].filter(({ id }) => router.hasTask(id)).map(({ source }) => source);

  it("counts a background task for its sender until it ends", async () => {
    routing = using({ background: true });
    expect(holders()).toEqual([]);
    await send(lead);
    expect(holders()).toEqual(["claude-desktop"]);
    launch.mock.calls[0]?.[1](ended("Done"));
    expect(holders()).toEqual([]);
  });

  it("counts a task in an open session for its worker only once it started", async () => {
    await send(lead);
    expect(holders()).toEqual([]);
    await router.call(codex, "wait_for_task", {});
    expect(holders()).toEqual(["codex"]);
  });
});

describe("parseRouting", () => {
  it("survives junk and removes broken parts", () => {
    expect(parseRouting("x")).toEqual({ flows: [], active: null, paused: [], reserve: 10, weekReserve: {}, expiringHours: 0, typed: {} });
    const parsed = parseRouting({
      active: "gone",
      paused: ["codex", "nope"],
      reserve: 25,
      typed: { grok: { remaining: 40, at: 5 }, codex: { remaining: 400, at: 5 } },
      flows: [
        null,
        {
          id: "a",
          name: " ",
          main: "nope",
          pools: [
            { id: "1", name: " big \n refactor ", providers: ["grok", "nope", "grok", "codex"], pick: "limit" },
            { id: "2", name: "BIG refactor" },
            { id: "3", name: "" },
          ],
        },
        { id: "a" },
      ],
    });
    expect(parsed).toMatchObject({ active: null, paused: ["codex"], reserve: 25, typed: { grok: { remaining: 40 } } });
    expect(parsed.flows).toEqual([
      {
        id: "a",
        name: "Flow",
        main: "claude-desktop",
        pools: [{ id: "1", name: "big refactor", providers: ["grok", "codex"], pick: "limit", decider: "lead", ask: true, background: false, shared: false, delegate: false, models: {} }],
      },
    ]);
  });

  it("keeps the weekly reserve of known clients and the expiring hours, and drops bad percents", () => {
    const parsed = parseRouting({ weekReserve: { claude: 10, codex: 0, grok: 101, opencode: "5", other: 5 }, expiringHours: 1.5 });
    expect(parsed.weekReserve).toEqual({ claude: 10, codex: 0 });
    expect(parsed.expiringHours).toBe(1.5);
    expect(parseRouting(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it.each([-1, "12", null, Number.NaN, Number.POSITIVE_INFINITY, [10]])("leaves both routing settings off when their value is %j", (value) => {
    expect(parseRouting({ weekReserve: value, expiringHours: value })).toMatchObject({ weekReserve: {}, expiringHours: 0 });
    expect(parseRouting({ weekReserve: value }).weekReserve).toEqual({});
  });

  it("keeps a model and effort per agent and difficulty, and drops what it cannot use", () => {
    const [flow] = parseRouting({
      flows: [
        {
          id: "a",
          pools: [
            {
              id: "1",
              name: "code",
              providers: ["codex", "claude-other"],
              models: {
                codex: { light: { model: "gpt-mini", effort: "low" }, hard: { model: "gpt big; rm", effort: "max" }, standard: "x" },
                "claude-other": { hard: { model: "claude-opus-5-5[1m]", effort: "xhigh" } },
                grok: { light: { model: "grok" } },
              },
            },
          ],
        },
      ],
    }).flows;
    const [code] = flow?.pools ?? [];
    expect(code?.models).toEqual({
      codex: { light: { model: "gpt-mini", effort: "low" } },
      "claude-other": { hard: { model: "claude-opus-5-5[1m]", effort: "xhigh" } },
    });
    if (code === undefined) {
      throw new Error("no pool");
    }
    expect(pickChoice(code, "codex", "light")).toEqual({ model: "gpt-mini", effort: "low" });
    expect(pickChoice(code, "codex", null)).toEqual({ model: "", effort: null });
    expect(pickChoice(code, "codex", "hard")).toEqual({ model: "", effort: "high" });
    expect(describeTiers(code, "claude-other")).toBe("claude-opus-5-5[1m] xhigh when hard");
    expect(describeTiers(code, "grok")).toBe("");
  });

  it("turns a flow made of linked blocks into pools", () => {
    const old = {
      id: "a",
      main: "claude-desktop",
      blocks: [
        { source: "claude-desktop", abilities: ["docs"] },
        { source: "grok", abilities: ["tests"] },
        { source: "codex", abilities: ["code", "tests"] },
      ],
      links: [{ from: "claude-desktop", to: "codex", ask: false }],
    };
    expect(parseRouting({ flows: [old], order: ["codex", "grok"] }).flows[0]?.pools).toMatchObject([
      { name: "code", providers: ["codex"], ask: false },
      { name: "tests", providers: ["codex", "grok"], ask: true },
    ]);
  });
});

describe("the folder and length limits of a task", () => {
  const listed = async (from: Caller) => (await router.call(from, "list_agents", {})).text;

  it("are named in list_agents, without the folders of other sessions", async () => {
    sessions = [lead, person("codex", "C:/work/bank"), person("claude-desktop", "C:/work/other", "claude-desktop:2")];
    const text = await listed(lead);
    expect(text).toContain("you may send work from C:/work/shop and the folders inside, or from a Git worktree of a repository there.");
    expect(text).toContain("at most 6000 characters for a task, 6000 for the notes of a redo and 200 for a check");
    expect(text).not.toMatch(/work\/(?:bank|other)/u);
  });

  it.each([
    ["the opening folder after a move into a project", { cwd: `${FOLDER}/cart`, root: FOLDER }, "from C:/work/shop and"],
    ["both folders after a move into a worktree from elsewhere", { cwd: "D:/trees/bank", home: FOLDER }, "from D:/trees/bank or C:/work/shop and"],
    ["only the folder that is allowed", { cwd: FOLDER, home: "C:/secret" }, "from C:/work/shop and"],
  ])("name %s", async (_name, place, words) => {
    expect(await listed({ ...lead, ...place })).toContain(words);
  });

  it("give a background agent its own folder without the path of the lead's folder", async () => {
    routing = using({ background: true });
    const text = await listed({ ...person("codex", `${FOLDER}/api`, "background:1"), scope: FOLDER });
    expect(text).toContain("from C:/work/shop/api and the folders inside, or from a Git worktree of a repository there that lies in the folder of the lead.");
  });

  it("refuse a check of 201 characters with its length and take one of 200", async () => {
    routing = using({ background: true });
    const check = `npm test ${"a".repeat(191)}`;
    expect(await send(lead, { check: `${check}b` })).toEqual({ error: true, text: "Give a check command in one line of at most 200 characters. This one has 201." });
    expect(await send(lead, { check: "a\nb" })).toEqual({ error: true, text: "Give a check command in one line of at most 200 characters." });
    expect(router.snapshot()).toEqual([]);
    expect((await send(lead, { check })).error).toBe(false);
  });
});

describe("Router", () => {
  it("follows the order, then skips paused and nearly empty subscriptions", async () => {
    await send(lead);
    routing = { ...routing, paused: ["codex"] };
    await send(lead);
    routing = using();
    readings = { codex: left(10) };
    await send(lead);
    expect(router.snapshot().map(({ toSource }) => toSource)).toEqual(["codex", "grok", "grok"]);
    readings = { codex: left(0), grok: left(3) };
    expect((await send(lead)).text).toContain("Nobody can take this now");
    expect((await router.call(lead, "list_agents", {})).text).toContain("codex (0% of the limit left, read 0 min ago, has a session in this folder, skipped now)");
  });

  it("can start with whoever has most of the limit left", async () => {
    routing = using({ pick: "limit", providers: ["opencode", "codex", "grok"] }, { typed: { grok: left(80) } });
    readings = { codex: left(60) };
    await send(lead);
    expect(router.snapshot()[0]?.toSource).toBe("grok");
  });

  it("carries a task there and the report back through turn ends", async () => {
    expect((await send(lead)).text).toContain("Task 1");
    expect(router.onStop(codex, "Shall I go on?", true)).toBeNull();
    expect(router.onStop(codex, "", false)).toContain("Test the cart");
    expect(router.snapshot()[0]?.state).toBe("working");
    expect(router.onStop(lead, "", false)).toBeNull();
    expect(router.onStop(codex, "All 12 tests pass.", false)).toBeNull();
    expect(router.onStop(lead, "", false)).toContain("All 12 tests pass.");
    expect(router.onStop(lead, "", false)).toBeNull();
  });

  it("keeps a task open while its agent asks the user, and says so to the sender", async () => {
    await send(lead);
    router.onStop(codex, "", false);
    expect(router.onStop(codex, "Which cart do you mean?", true)).toBeNull();
    expect(router.snapshot()[0]).toMatchObject({ state: "working", result: "" });
    expect((await router.call(lead, "wait_for_result", { id: "1" })).text).toContain("waits for the user in the codex session");
    router.renew(codex.id);
    expect((await router.call(lead, "wait_for_result", { id: "1" })).text).toContain("is in progress at codex");
    router.onStop(codex, "Tested the small cart.", false);
    expect(router.snapshot()[0]).toMatchObject({ state: "done", result: "Tested the small cart." });
  });

  it("keeps the task open when the agent stops with a form awaiting the user's choice", async () => {
    await send(lead);
    await router.call(codex, "wait_for_task", {});
    router.onStop({ ...codex, state: "waiting" }, "Select the cart to test.", true);
    expect(router.snapshot()[0]).toMatchObject({ state: "working", result: "" });
    expect((await router.call(lead, "wait_for_result", { id: "1" })).text).toContain("waits for the user in the codex session");
  });

  it("delivers the final report when a plan mode agent stops after wait_for_task without calling finish_task", async () => {
    await send(lead);
    expect((await router.call(codex, "wait_for_task", {})).text).toContain("Test the cart");
    const result = router.call(lead, "wait_for_result", { id: "1" });
    expect(router.onStop(codex, "All 12 cart tests pass.", true)).toBeNull();
    expect(router.snapshot()[0]).toMatchObject({ state: "done", result: "All 12 cart tests pass." });
    expect((await result).text).toContain("All 12 cart tests pass.");
  });

  it("lets agents wait for tasks and reports", async () => {
    const task = router.call(codex, "wait_for_task", {});
    await send(lead);
    expect((await task).text).toContain("Test the cart");
    const result = router.call(lead, "wait_for_result", { id: "1" });
    expect((await router.call(codex, "finish_task", { report: "done it" })).error).toBe(false);
    expect((await result).text).toContain("done it");
    expect((await router.call(lead, "wait_for_result", { id: "1" })).text).toContain("done it");
    expect((await router.call(codex, "wait_for_task", {})).text).toContain("No task yet");
    expect((await router.call(codex, "wait_for_result", { id: "1" })).error).toBe(true);
    expect((await router.call(codex, "finish_task", {})).error).toBe(true);
  });

  it("keeps waiting for a report while the task is only picked up", async () => {
    await send(lead);
    const result = router.call(lead, "wait_for_result", { id: "1" });
    router.onStop(codex, "", false);
    router.onStop(codex, "finally done", false);
    expect((await result).text).toContain("finally done");
  });

  it("keeps a task for later when the waiting agent has gone", async () => {
    const gone = new AbortController();
    const task = router.call(codex, "wait_for_task", {}, gone.signal);
    gone.abort();
    expect((await task).text).toContain("No task yet");
    await send(lead);
    expect(router.snapshot()[0]?.state).toBe("queued");
  });

  describe("when the caller stops waiting", () => {
    const wait = (from: Session, tool: string, signal: AbortSignal) => router.call(from, tool, { id: "1" }, signal);
    const sendWith = (signal: AbortSignal) => router.call(lead, "send_task", { kind: "Tests", task: "Test the cart" }, signal);

    it("does not hand a queued task to a call that was cancelled before it began", async () => {
      await send(lead);
      await wait(codex, "wait_for_task", AbortSignal.abort());
      expect(router.snapshot()[0]).toMatchObject({ state: "queued", startedAt: null });
      router.onStop(codex, "An unrelated answer", true);
      expect(router.snapshot()[0]).toMatchObject({ state: "queued", result: "" });
      expect((await router.call(codex, "wait_for_task", {})).text).toContain("Test the cart");
    });

    it("keeps a task that comes after a double cancel for the end of the turn", async () => {
      const gone = new AbortController();
      const waiting = wait(codex, "wait_for_task", gone.signal);
      gone.abort();
      gone.abort();
      await send(lead);
      await waiting;
      expect(router.onStop(codex, "An unrelated answer", false)).toContain("Test the cart");
      expect(router.snapshot()[0]).toMatchObject({ state: "working", result: "" });
    });

    it.each(["before", "during"])("brings a report at the end of the turn when the cancel came %s the wait", async (moment) => {
      const gone = new AbortController();
      await send(lead);
      await router.call(codex, "wait_for_task", {});
      const early = moment === "during" ? wait(lead, "wait_for_result", gone.signal) : null;
      gone.abort();
      await router.call(codex, "finish_task", { report: "All tests pass" });
      await (early ?? wait(lead, "wait_for_result", gone.signal));
      expect(router.snapshot()[0]).toMatchObject({ state: "done", returned: false });
      expect(router.onStop(lead, "", false)).toContain("All tests pass");
      expect(router.onStop(lead, "", false)).toBeNull();
    });

    it("does not bring a report again when the cancel comes after it", async () => {
      const gone = new AbortController();
      await send(lead);
      await router.call(codex, "wait_for_task", {});
      const waiting = wait(lead, "wait_for_result", gone.signal);
      await router.call(codex, "finish_task", { report: "All tests pass" });
      gone.abort();
      expect((await waiting).text).toContain("All tests pass");
      expect(router.onStop(lead, "", false)).toBeNull();
    });

    it.each([true, false])("sends nothing and asks nobody when the call was cancelled before it began, with ask %s", async (ask) => {
      routing = using({ background: true, ask });
      expect(await sendWith(AbortSignal.abort())).toEqual({ error: true, text: expect.stringContaining("was withdrawn") });
      expect(confirm).not.toHaveBeenCalled();
      expect(launch).not.toHaveBeenCalled();
      expect(router.snapshot()).toEqual([]);
    });

    it("does not start a task whose sender left just as the user approved it", async () => {
      routing = using({ background: true, ask: true });
      const gone = new AbortController();
      confirm.mockImplementationOnce(() => {
        gone.abort();
        return Promise.resolve("allow");
      });
      expect(await sendWith(gone.signal)).toEqual({ error: true, text: expect.stringContaining("was withdrawn") });
      expect(launch).not.toHaveBeenCalled();
      expect(router.snapshot()).toEqual([]);
    });

    it("lets a started task run on and brings its report at the end of the turn", async () => {
      routing = using({ background: true });
      const gone = new AbortController();
      await sendWith(gone.signal);
      gone.abort();
      expect(stop).not.toHaveBeenCalled();
      expect(router.snapshot()[0]?.state).toBe("working");
      launch.mock.calls[0]?.[1](ended("All tests pass"));
      expect(router.onStop(lead, "", false)).toContain("All tests pass");
    });
  });

  it("asks the user when the link says so", async () => {
    routing = using({ ask: true });
    confirm.mockResolvedValueOnce("deny");
    expect((await send(lead)).error).toBe(true);
    expect(router.snapshot()).toEqual([]);
    expect((await send(lead)).error).toBe(false);
    confirm.mockImplementationOnce(() => {
      sessions = [lead];
      return Promise.resolve("allow");
    });
    expect((await send(lead)).text).toContain("closed");
  });

  it("tells the sender that nobody can approve without a window, and records no answer of the user", async () => {
    routing = using({ ask: true });
    confirm.mockResolvedValueOnce("nobody");
    const reply = await send(lead);
    expect(reply).toEqual({ error: true, text: expect.stringContaining("runs without a window, so nobody can approve") });
    expect(reply.text).not.toContain("did not approve");
    expect(router.snapshot()).toEqual([]);
    expect(router.past().answers).toEqual([]);
  });

  it.each([
    ["deny", "The user did not approve"],
    ["expired", "The user did not answer in time"],
  ] as const)("tells the sender about the answer %s and records it", async (answer, text) => {
    routing = using({ ask: true });
    confirm.mockResolvedValueOnce(answer);
    expect(await send(lead)).toEqual({ error: true, text: expect.stringContaining(text) });
    expect(router.past().answers).toEqual([expect.objectContaining({ answer })]);
  });

  it("tells the sender that Whipster was closed before the user answered, and records no answer of the user", async () => {
    routing = using({ ask: true });
    const asking = vi.fn<RouterOptions["confirm"]>((_session, _request, signal) => new Promise((resolve) => signal?.addEventListener("abort", () => resolve("expired"))));
    router = new Router({ ...options(), confirm: asking });
    const sent = send(lead);
    router.stopAll();
    expect(await sent).toEqual({
      error: true, text: "Whipster was closed before the user answered, so the task was not sent. This is not a refusal. Send it again when Whipster runs.",
    });
    expect(router.snapshot()).toEqual([]);
    expect(router.past().answers).toEqual([]);
  });

  it("says that a withdrawn request is neither a refusal nor a timeout, and records no answer of the user", async () => {
    routing = using({ ask: true });
    confirm.mockResolvedValueOnce("withdrawn");
    const reply = await send(lead);
    expect(reply).toEqual({ error: true, text: expect.stringContaining("was withdrawn before the user answered") });
    expect(reply.text).not.toContain("did not");
    expect(router.past().answers).toEqual([]);
  });

  it("lets only the lead start work and stops endless passing", async () => {
    expect((await send(codex)).text).toContain("Only the lead");
    await send(lead);
    router.onStop(codex, "", false);
    routing = using({ shared: false });
    expect((await send(codex)).text).toContain("Only the lead");
    expect((await router.call(codex, "list_agents", {})).text).not.toContain("tests");
    routing = using();
    await send(codex);
    router.onStop(grok, "", false);
    expect(router.onStop(codex, "waiting for Grok", false)).toBeNull();
    expect(router.snapshot()[0]?.state).toBe("working");
    await send(grok);
    expect(router.snapshot().at(-1)?.hops).toBe(3);
    router.onStop(grok, "early", false);
    router.drop(codex.id);
    expect(router.onStop(grok, "", false)).toContain("did not finish");
  });

  it("limits how deep and how many tasks may be open", async () => {
    await Promise.all(Array.from({ length: 8 }, () => send(lead)));
    expect((await send(lead)).text).toContain("Too many");
  });

  it("stays inside the folder, the flow and the allowed folders", async () => {
    sessions = [lead, person("codex", "C:/work/other"), person("grok", `${FOLDER}/web`)];
    await send(lead);
    expect(router.snapshot()[0]?.toSource).toBe("grok");
    sessions = [lead];
    expect((await send(lead)).text).toContain("No open session");
    expect((await send(lead, { to: "opencode" })).text).toContain("Nobody");
    expect((await send(person("opencode"))).text).toContain("not part");
    expect((await send(person("claude-desktop", "C:/secret"))).text).toContain("not part");
  });

  it("does not guess between sessions in sibling folders", async () => {
    const [cart, menu] = [person("codex", `${FOLDER}/cart`, "codex:cart"), person("codex", `${FOLDER}/menu`, "codex:menu")];
    sessions = [lead, cart, menu];
    expect((await router.call(lead, "list_agents", {})).text).toContain("several folders, set folder to one of them: C:/work/shop/cart, C:/work/shop/menu");
    const { text, error } = await send(lead);
    expect(error).toBe(true);
    expect(text).toContain("C:/work/shop/cart, C:/work/shop/menu");
    expect(router.snapshot()).toEqual([]);
    expect(router.screen(lead)).not.toBeNull();
    await send(lead, { folder: menu.cwd });
    expect(router.snapshot()[0]?.to).toBe(menu.id);
    await send(lead);
    expect(router.snapshot()[1]?.to).toBe(cart.id);
  });

  it("takes the session in the nearest folder around the sender", async () => {
    const inner = person("claude-desktop", `${FOLDER}/cart/src`);
    sessions = [inner, person("codex", "C:/work", "codex:far"), person("codex", `${FOLDER}/cart`, "codex:near"), person("codex", `${inner.cwd}/ui`, "codex:below")];
    await send(inner);
    expect(router.snapshot()[0]?.to).toBe("codex:near");
  });

  it("refuses bad calls and works only with a flow turned on", async () => {
    expect((await send(lead, { task: " " })).error).toBe(true);
    expect((await send(lead, { kind: "magic" })).error).toBe(true);
    expect((await router.call(lead, "explode", {})).error).toBe(true);
    expect((await router.call(lead, "list_agents", {})).text).toContain("- tests: codex (limit unknown, has a session in this folder)");
    sessions = [lead];
    expect((await router.call(codex, "list_agents", {})).text).toContain("no session");
    routing = { ...routing, active: null };
    expect((await send(lead)).text).toContain("router is off");
  });

  it("passes unexpected failures on", async () => {
    routing = using({ ask: true });
    confirm.mockRejectedValueOnce(new Error("boom"));
    await expect(send(lead)).rejects.toThrow("boom");
  });
});

describe("background work", () => {
  beforeEach(() => {
    routing = using({ background: true });
    sessions = [lead];
  });

  it("starts the first agent without an open session and brings its report back", async () => {
    expect((await router.call(lead, "list_agents", {})).text).toContain("starts in the background");
    expect((await send(lead)).text).toContain("Task 1 was started in the background by codex");
    expect(confirm).not.toHaveBeenCalled();
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ id: "1", client: "codex", cwd: FOLDER, text: "Test the cart", check: "" });
    const waiting = router.call(lead, "wait_for_result", { id: "1" });
    launch.mock.calls[0]?.[1](ended("All good"));
    expect((await waiting).text).toContain("All good");
    expect(router.snapshot()[0]).toMatchObject({ state: "done", background: true });
  });

  it("asks the user who decides about a command that checks the work", async () => {
    await send(lead, { check: "npm test" });
    expect(confirm.mock.calls[0]?.[1]).toEqual({ title: "→ codex / grok (tests)", detail: "Test the cart\n\n$ npm test", remembers: true });
    expect(launch.mock.calls[0]?.[0].check).toBe("npm test");
    confirm.mockResolvedValue("deny");
    expect((await send(lead, { check: "npm test" })).error).toBe(true);
    expect((await send(lead, { check: "a\nb" })).error).toBe(true);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("works in one project of a folder with many", async () => {
    routing = using({ background: true });
    const folder = `${FOLDER}/cart`;
    expect((await send(lead, { folder, check: "npm test" })).error).toBe(false);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ cwd: folder, text: "Test the cart" });
    expect(confirm.mock.calls[0]?.[1].detail).toBe(`Test the cart\n\n${folder}\n\n$ npm test`);
    expect((await send(lead, { folder: `${FOLDER}/menu` })).text).toContain("by codex");
    const refused = await Promise.all(["C:/work", "cart", `${FOLDER}/../other`, `${FOLDER}/link`, `${FOLDER}/gone`].map((wrong) => send(lead, { folder: wrong })));
    expect(refused.every(({ text }) => text.includes("inside C:/work/shop"))).toBe(true);
  });

  it("works in a Git worktree of a repository inside the session folder", async () => {
    routing = using({ background: true });
    expect((await send(lead, { folder: "D:/trees/shop-fix" })).error).toBe(false);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ cwd: "D:/trees/shop-fix" });
    expect((await send(lead, { folder: "D:/trees/other" })).text).toContain("or of a Git worktree");
    expect((await send(lead, { folder: "D:/elsewhere" })).error).toBe(true);
  });

  it("reaches every project of the folder the session was opened in after it moved to one of them", async () => {
    const moved = { ...lead, cwd: `${FOLDER}/cart`, root: FOLDER };
    sessions = [moved];
    expect((await send(moved, { folder: `${FOLDER}/menu` })).error).toBe(false);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ cwd: `${FOLDER}/menu` });
    const refused = await send(moved, { folder: "C:/work" });
    expect(refused.text).toContain("inside C:/work/shop,");
    expect((await send({ ...lead, cwd: `${FOLDER}/cart` }, { folder: `${FOLDER}/menu` })).error).toBe(true);
  });

  it("lets a session that moved to an outside worktree send work to another project under the allowed folder it was opened in", async () => {
    router = new Router({ ...options(), inScope: ({ cwd }) => cwd.startsWith(FOLDER) });
    const moved = { ...lead, cwd: "D:/trees/shop-fix", root: FOLDER };
    sessions = [moved];
    expect((await send(moved, { folder: `${FOLDER}/menu` })).error).toBe(false);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ cwd: `${FOLDER}/menu` });
  });

  it.each([{}, { root: "D:/elsewhere" }])("refuses a session working outside the allowed folders with %j", async (opened) => {
    router = new Router({ ...options(), inScope: ({ cwd }) => cwd.startsWith(FOLDER) });
    const outside = { ...lead, cwd: "D:/trees/shop-fix", ...opened };
    sessions = [outside];
    expect(await send(outside, { folder: `${FOLDER}/menu` })).toEqual({ error: true, text: "This session is not part of the active flow." });
    expect(router.snapshot()).toEqual([]);
  });

  it("keeps the folder that let the lead in with a delegated task after a restart, and still loads tasks stored without it", async () => {
    routing = using({ background: true, delegate: true });
    const configured = { ...options(), inScope: ({ cwd }: Pick<Session, "cwd">) => cwd.startsWith(FOLDER), runners: () => ({ codex: { read: ["own"], run: [], edit: [], report: [] } }) };
    router = new Router(configured);
    const moved = { ...lead, cwd: "D:/trees/shop-fix", root: FOLDER };
    sessions = [moved];
    expect((await send(moved, { delegate: true })).error).toBe(false);
    const saved = JSON.parse(JSON.stringify(router.saved())) as { tasks: Record<string, unknown>[] };
    const reloaded = (tasks: readonly object[]) => new Router({ ...configured, saved: { ...saved, tasks } }).snapshot()[0];
    expect(reloaded(saved.tasks)).toMatchObject({ id: "1", cwd: "D:/trees/shop-fix", scope: FOLDER });
    const old = reloaded(saved.tasks.map(({ scope: _scope, ...task }) => task));
    expect(old).toMatchObject({ id: "1", cwd: "D:/trees/shop-fix", brief: "Test the cart", delegate: true });
    expect(old).not.toHaveProperty("scope");
  });

  it("stops a delegate in an outside worktree once the lead's folder is no longer allowed", async () => {
    routing = using({ background: true, delegate: true });
    let allowed = FOLDER;
    router = new Router({
      ...options(),
      inScope: ({ cwd }) => cwd.startsWith(allowed),
      runners: () => ({ codex: { read: ["own"], run: [], edit: [], report: [] } }),
    });
    const moved = { ...lead, cwd: "D:/trees/shop-fix", root: FOLDER };
    sessions = [moved];
    await send(moved, { delegate: true });
    const delegate = { ...person("codex", moved.cwd, "background:1"), scope: FOLDER };
    allowed = "C:/other";
    expect(await send(delegate)).toEqual({ error: true, text: "This session is not part of the active flow." });
    allowed = FOLDER;
    expect((await send(delegate)).error).toBe(false);
    expect(router.snapshot()[1]).toMatchObject({ parentId: "1", cwd: moved.cwd, toSource: "grok" });
  });

  describe("a delegate that names another worktree of the repository", () => {
    const tree = `${FOLDER}/trees/api-fix`;
    const outside = "D:/trees/api-fix";
    const start = async () => {
      routing = using({ background: true, delegate: true });
      router = new Router({
        ...options(),
        inScope: ({ cwd }) => cwd.startsWith(FOLDER),
        repoOf: (path) => (path === tree || path === outside ? `${FOLDER}/api` : null),
        runners: () => ({ codex: { read: ["own"], run: [], edit: [], report: [] } }),
      });
      expect((await send(lead, { delegate: true, folder: `${FOLDER}/api` })).error).toBe(false);
      return { ...person("codex", `${FOLDER}/api`, "background:1"), scope: router.snapshot()[0]?.scope ?? "" };
    };

    it("is refused when the worktree lies outside the folder that let its lead in, though the lead may name it", async () => {
      const delegate = await start();
      expect(await send(delegate, { folder: outside })).toEqual({ error: true, text: expect.stringContaining("Give the full path") });
      expect(router.snapshot()).toHaveLength(1);
      expect((await send(lead, { folder: outside })).error).toBe(false);
    });

    it("is allowed when the worktree lies in that folder, while other projects there stay closed", async () => {
      const delegate = await start();
      expect((await send(delegate, { folder: `${FOLDER}/menu` })).text).toContain("Give the full path");
      expect((await send(delegate, { folder: tree })).error).toBe(false);
      expect(router.snapshot()[1]).toMatchObject({ parentId: "1", cwd: tree, toSource: "grok" });
    });

    it("is refused when the run carries no scope from its lead", async () => {
      const { scope: _scope, ...delegate } = await start();
      expect((await send(delegate, { folder: tree })).text).toContain("Give the full path");
      expect(router.snapshot()).toHaveLength(1);
    });

    it("is not offered in list_agents when the run carries no scope from its lead", async () => {
      const { scope: _scope, ...delegate } = await start();
      const { text } = await router.call(delegate, "list_agents", {});
      expect(text).toContain("you may send work from C:/work/shop/api and the folders inside. Set folder");
      expect(text).not.toContain("worktree");
    });
  });

  it("tells only the lead which background pools accept delegate: true", async () => {
    const listed = async (from: Session) => (await router.call(from, "list_agents", {})).text;
    routing = using({ background: true, delegate: true });
    expect(await listed(lead)).toContain("- tests (accepts delegate: true): codex");
    expect(await listed(codex)).toContain("- tests: grok");
    routing = using({ background: true });
    expect(await listed(lead)).toContain("- tests: codex");
    routing = using({ background: false, delegate: true });
    expect(await listed(lead)).toContain("- tests: codex");
  });

  it("starts the agent with the model and effort set for the difficulty", async () => {
    routing = using({
      background: true,
      providers: ["codex"],
      models: { codex: { light: { model: "gpt-mini", effort: "low" }, hard: { model: "gpt-big", effort: "xhigh" } } },
    });
    expect((await router.call(lead, "list_agents", {})).text).toContain("gpt-mini low when light, gpt-big xhigh when hard");
    await send(lead, { difficulty: "light", folder: `${FOLDER}/a` });
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ model: "gpt-mini", effort: "low" });
    expect((await send(lead, { difficulty: "hard" })).text).toContain("Say in reason");
    expect((await send(lead, { difficulty: "huge" })).text).toContain("light, standard or hard");
    await send(lead, { difficulty: "hard", reason: "a deep refactor", check: "npm test", folder: `${FOLDER}/b` });
    expect(router.snapshot()[1]?.text).toBe(`Test the cart\n\n${FOLDER}/b\n\n$ npm test\n\ngpt-big xhigh (a deep refactor)`);
    expect(launch.mock.calls[1]?.[0]).toMatchObject({ model: "gpt-big", effort: "xhigh" });
    await send(lead, { folder: `${FOLDER}/c` });
    expect(launch.mock.calls[2]?.[0]).not.toHaveProperty("model");
    expect(launch.mock.calls[2]?.[0]).not.toHaveProperty("effort");
  });

  it("keeps the reason of a hard task when the taker has no model or effort", async () => {
    routing = using();
    sessions = [lead, codex];
    await send(lead, { difficulty: "hard", reason: "a deep refactor" });
    expect(router.snapshot()[0]?.text).toBe("Test the cart\n\na deep refactor");
  });

  it("gives OpenCode a model but no effort", async () => {
    routing = using({ background: true, providers: ["opencode"], models: { opencode: { standard: { model: "big", effort: "high" } } } });
    const opencode = new Router({
      routing: () => routing,
      limits: () => currentLimits(readings, routing.typed, Date.now()),
      sessions: () => sessions,
      inScope: () => true,
      realPath: (path) => path,
      repoOf: () => null,
      findCommit: (_folder, commit) => Promise.resolve(commit),
      confirm,
      onChange: vi.fn<() => void>(),
      canLaunch: () => true,
      launch,
      waitMs: () => 30,
      isKnownCheck: () => false,
      rememberCheck: vi.fn<RouterOptions["rememberCheck"]>(),
      readChange: vi.fn<RouterOptions["readChange"]>(), settle: vi.fn<RouterOptions["settle"]>(),
      now: Date.now,
    });
    await opencode.call(lead, "send_task", { kind: "tests", task: "Test the cart" });
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ client: "opencode", model: "big" });
    expect(launch.mock.calls[0]?.[0]).not.toHaveProperty("effort");
  });

  it("starts nothing from the queue once Whipster stops", async () => {
    routing = using({ background: true, providers: ["codex"] });
    await send(lead);
    await send(lead);
    router.stopAll();
    launch.mock.calls[0]?.[1](ended("stopped", "user"));
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("keeps the open task limit when approvals end together", async () => {
    routing = using({ background: true, ask: true });
    await Promise.all(Array.from({ length: 7 }, () => send(lead)));
    const approvals: ((value: Answer) => void)[] = [];
    confirm.mockImplementation(() => new Promise((resolve) => approvals.push(resolve)));
    const both = [send(lead), send(lead)];
    await Promise.resolve();
    approvals.forEach((resolve) => resolve("allow"));
    expect((await Promise.all(both)).map(({ error }) => error)).toEqual([false, true]);
  });

  it("gives one agent one task per folder, then picks the next and then makes the task wait", async () => {
    await send(lead);
    await send(lead);
    expect(launch.mock.calls.map(([job]) => job.client)).toEqual(["codex", "grok"]);
    expect((await router.call(lead, "list_agents", {})).text).toContain("busy in the background");
    expect((await send(lead)).text).toContain("is in the queue");
    expect((await router.call(lead, "wait_for_result", { id: "3" })).text).toContain("waits in the queue, 0 min");
    expect(launch).toHaveBeenCalledTimes(2);
    launch.mock.calls[1]?.[1](ended("done"));
    expect(launch.mock.calls[2]?.[0]).toMatchObject({ id: "3", client: "grok" });
  });

  it("does not start an agent twice when two approvals end together", async () => {
    routing = using({ background: true, providers: ["codex"] });
    const approvals: ((value: Answer) => void)[] = [];
    confirm.mockImplementation(() => new Promise((resolve) => approvals.push(resolve)));
    const both = [send(lead, { check: "npm test" }), send(lead, { check: "npm test" })];
    approvals.forEach((resolve) => resolve("allow"));
    const results = await Promise.all(both);
    expect(results.map(({ error }) => error)).toEqual([false, false]);
    expect(router.snapshot().map(({ state }) => state)).toEqual(["working", "queued"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  describe("work modes", () => {
    let turbo: boolean;
    const working = () => router.snapshot().filter(({ state }) => state === "working");
    const sendMany = (count: number, extra: (index: number) => object = () => ({})) =>
      Promise.all(Array.from({ length: count }, (_, index) => send(lead, extra(index))));

    beforeEach(() => {
      turbo = true;
      routing = using({ background: true });
      router = new Router({ ...options(), turbo: () => turbo });
    });

    it("keeps at most four agents at work in Normal, also across projects", async () => {
      turbo = false;
      await sendMany(5, (index) => ({ folder: `${FOLDER}/project-${index}` }));
      expect(working()).toHaveLength(4);
      expect((await router.call(lead, "list_agents", {})).text).toContain("Mode: Normal. At most 4 background agents");
      expect((await send(lead, { folder: `${FOLDER}/project-6` })).text).toContain("because the most agents allowed in this mode already work");
      launch.mock.calls[0]?.[1](ended("done"));
      expect(working().map(({ id }) => id)).toEqual(["2", "3", "4", "5"]);
    });

    it("runs twelve agents in one project in Turbo, shared evenly, and takes the next task when one ends", async () => {
      await sendMany(40);
      expect(working()).toHaveLength(12);
      expect(working().filter(({ toSource }) => toSource === "codex")).toHaveLength(6);
      expect((await send(lead)).text).toContain("Too many open tasks");
      launch.mock.calls[0]?.[1](ended("done"));
      expect(working().map(({ id }) => id)).toContain("13");
      expect(working()).toHaveLength(12);
    });

    it("lets running agents finish after Turbo is turned off and starts new ones only below four", async () => {
      await sendMany(6);
      turbo = false;
      await send(lead, { folder: "D:/trees/one" });
      launch.mock.calls.slice(0, 2).forEach(([, finish]) => finish(ended("done")));
      expect(working()).toHaveLength(4);
      expect(router.snapshot().at(-1)?.state).toBe("queued");
      launch.mock.calls[2]?.[1](ended("done"));
      expect(router.snapshot().at(-1)?.state).toBe("working");
      expect(working()).toHaveLength(4);
    });

    it("names the least busy agent first in the list and in the question, and starts that one", async () => {
      routing = using({ background: true, ask: true, providers: ["codex", "grok"] });
      const firstTaker = async () => /- tests.*?: (\w+)/u.exec((await router.call(lead, "list_agents", {})).text)?.[1];
      const before = await firstTaker();
      await send(lead, { folder: `${FOLDER}/project-1` });
      expect(working()[0]?.toSource).toBe(before);
      const after = await firstTaker();
      expect(after).not.toBe(before);
      await send(lead);
      expect(working()[1]?.toSource).toBe(after);
    });

    it("keeps the user's own order of agents in Turbo", async () => {
      routing = using({ background: true, pick: "order", providers: ["codex", "grok"] });
      await sendMany(3);
      expect(working().map(({ toSource }) => toSource)).toEqual(["codex", "codex", "codex"]);
    });

    it("lets the lead start its own subagent while every place is taken, also by other projects", async () => {
      turbo = false;
      expect(router.screen(lead)).not.toBeNull();
      await sendMany(4, (index) => ({ folder: `${FOLDER}/project-${index}` }));
      const other = person("claude-desktop", "D:/other", "claude-desktop:2");
      expect(router.screen(other)).toBeNull();
      launch.mock.calls[0]?.[1](ended("done"));
      expect(router.screen(other)).not.toBeNull();
    });

    it("keeps one agent of a kind writing results into a project folder in Turbo", async () => {
      routing = using({ background: true, providers: ["codex"] });
      await sendMany(2, () => ({ output: "var/research" }));
      await send(lead);
      expect(router.snapshot().map(({ state }) => state)).toEqual(["working", "queued", "working"]);
    });
  });

  it("skips tools that are not connected", async () => {
    routing = using({ background: true, providers: ["opencode"] });
    expect((await router.call(lead, "list_agents", {})).text).toContain("not connected");
    expect((await send(lead)).error).toBe(true);
  });

  it("ends when the session that sent it closes, the waiting tasks first", async () => {
    routing = using({ background: true, providers: ["codex"] });
    await send(lead);
    await send(lead);
    const other = person("claude-desktop", FOLDER, "claude-desktop:2");
    await send(other);
    leave(() => expect(router.snapshot().map(({ state }) => state)).toEqual(["working", "queued", "queued"]));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(router.snapshot()).toMatchObject([
      { state: "failed", failure: "closed", result: "The session that sent this task was closed." },
      { state: "failed", failure: "closed" },
      { state: "working", from: other.id },
    ]);
    expect(launch.mock.calls.map(([job]) => job.id)).toEqual(["1", "3"]);
  });

  it("starts nothing for a closed sender, neither from its queue nor after a late approval", async () => {
    routing = using({ background: true, providers: ["codex"] });
    const [first, second] = [`${FOLDER}/a`, `${FOLDER}/b`];
    await send(lead, { folder: first });
    await send(lead, { folder: first });
    await send(lead, { folder: first });
    leave(() => {
      routing = using({ background: true, providers: ["codex", "grok"] });
    });
    sessions = [lead];
    expect(launch).toHaveBeenCalledTimes(1);
    expect(router.snapshot().map(({ failure }) => failure)).toEqual(["closed", "closed", "closed"]);
    routing = using({ background: true, ask: true });
    confirm.mockImplementationOnce(() => {
      sessions = [];
      router.drop(lead.id);
      return Promise.resolve("allow");
    });
    const { text, error } = await send(lead, { folder: second, check: "make it" });
    expect([error, text]).toEqual([true, "The session that sent this task was closed in the meantime."]);
    expect(router.snapshot()).toHaveLength(3);
  });

  it("lets an open session finish what it started when the sender closes, but takes back what waits", async () => {
    routing = using({ providers: ["codex"] });
    sessions = [lead, codex];
    await send(lead);
    await send(lead);
    router.onStop(codex, "", false);
    leave();
    expect(router.snapshot().map(({ state }) => state)).toEqual(["working", "failed"]);
  });

  it("stops a task and keeps what it had done", async () => {
    await send(lead);
    router.cancel("1");
    router.cancel("1");
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "user", result: "The user stopped this task." });
    launch.mock.calls[0]?.[1]({ ...ended("half done", "agent"), place: "C:/runs/one" });
    expect(stop).toHaveBeenCalledTimes(1);
    const { text } = await router.call(lead, "wait_for_result", { id: "1" });
    expect(text).toContain("half done");
    expect(text).toContain("C:/runs/one");
    await send(lead);
    launch.mock.calls[1]?.[1](ended("broken", "check"));
    expect(router.snapshot()[1]).toMatchObject({ state: "failed", result: "broken" });
    await send(lead);
    router.stopAll();
    expect(stop).toHaveBeenCalledTimes(2);
  });
});

describe("suggestFlow", () => {
  const connected = { claude: false, codex: false, grok: false, opencode: false };

  it("gives the work to the other tools", () => {
    const flow = suggestFlow({ ...connected, claude: true, codex: true, grok: true }, ["claude-other"], "S");
    expect(flow?.main).toBe("claude-other");
    expect(flow?.pools.map(({ name, providers }) => [name, ...providers])).toEqual([
      ["any", "codex", "grok"],
      ["code", "codex", "grok"],
      ["tests", "codex", "grok"],
      ["review", "codex", "grok"],
      ["research", "grok", "codex"],
    ]);
    expect(parseRouting({ flows: [flow] }).flows[0]).toEqual(flow);
  });

  it("copes with one tool and with none", () => {
    expect(suggestFlow({ ...connected, claude: true }, [], "S")).toMatchObject({
      main: "claude-desktop",
      pools: [{ name: "any", providers: ["claude-cli"], ask: false }, {}, {}, {}, {}],
    });
    expect(suggestFlow({ ...connected, codex: true }, [], "S")).toBeNull();
    expect(suggestFlow(connected, [], "S")).toBeNull();
  });
});

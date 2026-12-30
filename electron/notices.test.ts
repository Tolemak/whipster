import { describe, expect, it } from "vitest";
import { parseRouting } from "../src/core/flow.ts";
import { normalize } from "../src/core/normalize.ts";
import { parseSettings } from "../src/core/settings.ts";
import type { Readings } from "../src/core/limits.ts";
import { QUIET_AFTER_MINUTES, REMIND_AFTER_MINUTES } from "../src/core/live.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import type { AppState, Written } from "../src/core/types.ts";
import { MESSAGES } from "../src/i18n.ts";
import { limitNotices, notices } from "./notices.ts";

const MINUTE = 60_000;
const START = 1_000_000_000;
const QUIET = QUIET_AFTER_MINUTES * MINUTE;
const REMIND = REMIND_AFTER_MINUTES * MINUTE;
const USER_DECIDES = parseRouting({ active: "f", flows: [{ name: "f", main: "codex", pools: [{ name: "p", providers: ["grok"], decider: "user" }] }] });
const PLACE = { flow: USER_DECIDES.flows[0]?.id, pool: USER_DECIDES.flows[0]?.pools[0]?.id };

function watch() {
  let now = START;
  let written: Written | undefined;
  const settings = parseSettings({});
  const supervisor = new Supervisor({ settings: () => settings, onChange: () => undefined, onCount: () => undefined, now: () => now, waitMs: 50, isAlive: () => true });
  let next = notices(() => now);
  const read = () => next({ ...supervisor.snapshot(), routing: parseRouting({}), tasks: [] } as unknown as AppState, "en").map(({ kind }) => kind);
  const pass = (minutes: number) => {
    const end = now + minutes * MINUTE;
    const found: string[] = [];
    while (now < end) {
      now += MINUTE / 2;
      supervisor.refresh(() => written);
      found.push(...read());
    }
    return found;
  };
  const fire = async (name: string, extra: object = {}) => {
    const event = normalize("claude", "claude-desktop", { hook_event_name: name, session_id: "s", cwd: "C:/work", transcript_path: "/log", ...extra });
    if (event === null) {
      throw new Error("event not recognised");
    }
    await supervisor.handle(event);
    return read();
  };
  const limits = (readings: Readings) => {
    supervisor.checkLimits(readings);
    return read();
  };
  const write = () => {
    written = { size: now, at: now };
  };
  const restart = () => {
    next = notices(() => now);
    return read();
  };
  read();
  return { pass, fire, limits, write, restart, supervisor, now: () => now };
}

it("tells once about ten minutes of silence and again only after new activity", async () => {
  const { pass, fire, write } = watch();
  await fire("UserPromptSubmit");
  expect(pass(9.5)).toEqual([]);
  expect(pass(0.5)).toEqual(["silence"]);
  expect(pass(60)).toEqual([]);
  write();
  expect(pass(9.5)).toEqual([]);
  expect(pass(0.5)).toEqual(["silence"]);
  await fire("UserPromptSubmit");
  expect(pass(10)).toEqual(["silence"]);
  await fire("Stop");
  expect(pass(60)).toEqual([]);
  expect([QUIET, REMIND]).toEqual([10 * MINUTE, 15 * MINUTE]);
});

it.each([
  ["plain wait", "Notification", {}, "waiting"],
  ["error", "StopFailure", { error: "server_error" }, "error"],
])("reminds once of a %s after fifteen minutes, counted again from new activity", async (_name, event, extra, kind) => {
  const { pass, fire, write } = watch();
  expect(await fire(event, extra)).toEqual([kind]);
  expect(pass(14.5)).toEqual([]);
  expect(pass(0.5)).toEqual(["reminder"]);
  expect(pass(60)).toEqual([]);
  await fire("UserPromptSubmit");
  expect(await fire(event, extra)).toEqual([kind]);
  expect(pass(10)).toEqual([]);
  write();
  expect(pass(14.5)).toEqual([]);
  expect(pass(0.5)).toEqual(["reminder"]);
});

it("keeps quiet while a session waits for its limit and reminds after the limit is back", async () => {
  const { pass, fire, limits, restart, supervisor, now } = watch();
  expect(await fire("StopFailure", { error: "rate_limit" })).toEqual(["limit"]);
  const resetsAt = now() + 60 * MINUTE;
  limits({ claude: { remaining: 0, at: now(), windows: [{ label: "session", remaining: 0, resetsAt }] } });
  expect(pass(60)).toEqual([]);
  expect(limits({})).toEqual([]);
  supervisor.markTold(new Set(["claude-desktop:s"]));
  expect(pass(14.5)).toEqual([]);
  expect(pass(0.5)).toEqual(["reminder"]);
  expect(pass(60)).toEqual([]);
  expect(restart()).toEqual([]);
  expect(pass(60)).toEqual([]);
});

it("sends nothing overdue at the start and still reminds of a wait that is not due yet", async () => {
  const { pass, fire, restart } = watch();
  await fire("Notification");
  await fire("UserPromptSubmit", { session_id: "silent" });
  pass(16);
  await fire("Notification", { session_id: "fresh" });
  pass(5);
  expect(restart()).toEqual([]);
  expect(pass(9.5)).toEqual([]);
  expect(pass(0.5)).toEqual(["reminder"]);
  expect(pass(60)).toEqual([]);
});

it("reminds once of a change that waits for the user, in each round", () => {
  let now = START;
  const state = (task: object) =>
    ({
      routing: USER_DECIDES,
      sessions: [],
      approvals: [],
      tasks: [{ ...PLACE, id: "a", from: "x", fromSource: "codex", state: "done", decision: "wait", returned: false, rounds: 0, endedAt: START, ...task }],
    }) as unknown as AppState;
  const next = notices(() => now);
  const at = (minutes: number, rounds: number) => {
    now = START + minutes * MINUTE;
    return next(state({ rounds }), "en").map(({ kind }) => kind);
  };
  next({ ...state({}), tasks: [] }, "en");
  expect([at(0, 0), at(14, 0), at(15, 0), at(40, 0)]).toEqual([["change"], [], ["reminder"], []]);
  expect([at(41, 1), at(55, 1), at(56, 1), at(90, 1)]).toEqual([["change"], [], ["reminder"], []]);
  const restarted = notices(() => now);
  expect(restarted(state({}), "en")).toEqual([]);
  now += 60 * MINUTE;
  expect(restarted(state({}), "en")).toEqual([]);
});

it.each(["en", "pl"] as const)("gives the outside message only the project and what waits, in %s", (lang) => {
  const hidden = "secret";
  const session = { source: "codex", project: "shop", cwd: hidden, transcript: hidden, tasks: [{ text: hidden }], quietMinutes: 0, lastSeen: START };
  const task = { ...PLACE, from: "idle", fromSource: "codex", project: "shop", title: hidden, text: hidden, check: hidden, notes: hidden, cwd: hidden, state: "done", rounds: 0, endedAt: START, returned: false };
  const empty = { routing: USER_DECIDES, sessions: [], approvals: [], tasks: [] } as unknown as AppState;
  const busy = {
    ...empty,
    sessions: [
      { ...session, id: "idle", state: "idle" },
      { ...session, id: "waits", state: "waiting" },
      { ...session, id: "fails", state: "waiting", failure: "error", project: undefined },
      { ...session, id: "silent", state: "working", quietMinutes: 10 },
    ],
    approvals: [{ id: "p", sessionId: "idle", source: "codex", cwd: hidden, toolName: hidden, detail: hidden }],
    tasks: [{ ...task, id: "change", decision: "wait" }, { ...task, id: "report", decision: null }],
  } as unknown as AppState;
  let now = START;
  const next = notices(() => now);
  next(empty, lang);
  const first = next(busy, lang);
  now += REMIND;
  const late = { ...busy, sessions: busy.sessions.map((waiting) => ({ ...waiting, overdue: waiting.state === "waiting" })) };
  const found = [...first, ...next(late, lang), ...limitNotices(busy.sessions.slice(0, 1), lang)];
  const { alerts, decisions } = MESSAGES[lang];
  expect(found.map(({ message }) => message)).toEqual([
    { title: "Whipster", kind: "approval", text: `shop: ${alerts.approval}` },
    { title: "Whipster", kind: "waiting", text: `shop: ${alerts.waiting}` },
    { title: "Whipster", kind: "error", text: `codex: ${alerts.error}` },
    { title: "Whipster", kind: "silence", text: `shop: ${alerts.silent}` },
    { title: "Whipster", kind: "change", text: `shop: ${decisions.wait}` },
    { title: "Whipster", kind: "report", text: `shop: ${alerts.report}` },
    { title: "Whipster", kind: "reminder", text: `shop: ${alerts.reminder}: ${alerts.waiting}` },
    { title: "Whipster", kind: "reminder", text: `codex: ${alerts.reminder}: ${alerts.error}` },
    { title: "Whipster", kind: "reminder", text: `shop: ${alerts.reminder}: ${decisions.wait}` },
    { title: "Whipster", kind: "limit-back", text: `shop: ${alerts.limitBack}` },
  ]);
});

it("announces each wait once, including simultaneous waits and late idle leads", () => {
  const next = notices();
  const task = { id: "a", from: "s", state: "done", returned: false, decision: null };
  const session = { id: "s", source: "codex", state: "working", failure: "" };
  const state = { routing: parseRouting({}), tasks: [task], sessions: [session], approvals: [] } as unknown as AppState;
  expect(next({ ...state, tasks: [] }, "pl")).toEqual([]);
  expect(next(state, "pl")).toEqual([]);
  session.state = "idle";
  expect(next(state, "pl")).toHaveLength(1);
  session.state = "working";
  next(state, "pl");
  session.state = "idle";
  expect(next(state, "pl")).toEqual([]);
  session.state = "waiting";
  expect(next(state, "en")).toHaveLength(1);
  session.failure = "limit";
  expect(next(state, "pl")[0]?.body).toMatch(/limit/iu);
  session.failure = "error";
  expect(next(state, "en")[0]?.body).toMatch(/error/iu);
  session.failure = "waiting";
  const batch = { ...state, tasks: [{ ...task, decision: "wait" }], approvals: [{ id: "p", sessionId: "s" }] } as unknown as AppState;
  expect(next(batch, "pl")).toHaveLength(2);
  expect(next(batch, "en")).toEqual([]);
  expect(next({ ...batch, approvals: [] }, "en")).toEqual([]);
  const restart = notices();
  expect(restart(batch, "en")).toEqual([]);
  expect(restart(batch, "en")).toEqual([]);
});

it.each(["error", "limit"] as const)("announces one %s and one approval when the approval expires", (failure) => {
  const next = notices();
  const session = { id: "s", source: "codex", state: "working" };
  const state = { routing: parseRouting({}), tasks: [], sessions: [session], approvals: [] } as unknown as AppState;
  const failed = { ...state, sessions: [{ ...session, state: "waiting", failure }] } as unknown as AppState;
  const asked = { ...failed, approvals: [{ id: "p", sessionId: "s", source: "codex", toolName: "Bash" }] } as unknown as AppState;
  next(state, "en");
  expect([failed, asked, asked, failed, failed].map((step) => next(step, "en").map(({ body }) => body))).toEqual([
    [MESSAGES.en.alerts[failure]], ["Bash"], [], [], [],
  ]);
  next(state, "en");
  expect(next(failed, "en")).toHaveLength(1);
});

it("announces a failure that comes while an approval is open", () => {
  const next = notices();
  const session = { id: "s", source: "codex", state: "waiting" };
  const approvals = [{ id: "p", sessionId: "s", source: "codex", toolName: "Bash" }];
  const asked = { routing: parseRouting({}), tasks: [], sessions: [session], approvals } as unknown as AppState;
  const failed = { ...asked, sessions: [{ ...session, failure: "error" }] } as unknown as AppState;
  next(asked, "en");
  expect(next(failed, "en").map(({ body }) => body)).toEqual([MESSAGES.en.alerts.error]);
  expect(next({ ...failed, approvals: [] }, "en")).toEqual([]);
});

it("follows a session through a failure, a refresh, new work and a plain wait", async () => {
  const next = notices();
  const settings = parseSettings({});
  const supervisor = new Supervisor({ settings: () => settings, onChange: () => undefined, onCount: () => undefined, now: () => 1000, waitMs: 50 });
  const read = () => next({ ...supervisor.snapshot(), routing: parseRouting({}), tasks: [] } as unknown as AppState, "en").map(({ body }) => body);
  const fire = async (name: string, error = "") => {
    const event = normalize("claude", "claude-desktop", { hook_event_name: name, session_id: "s", cwd: "C:/work", error });
    if (event === null) {
      throw new Error("event not recognised");
    }
    await supervisor.handle(event);
    return read();
  };
  const { error, waiting } = MESSAGES.en.alerts;
  await fire("UserPromptSubmit");
  expect(await fire("StopFailure", "server_error")).toEqual([error]);
  supervisor.refresh(() => undefined);
  expect(read()).toEqual([]);
  expect(await fire("UserPromptSubmit")).toEqual([]);
  expect(await fire("StopFailure", "server_error")).toEqual([error]);
  expect(await fire("Notification")).toEqual([waiting]);
  expect(await fire("Notification")).toEqual([]);
});

describe("finished work of a lead", () => {
  const LED = parseRouting({ active: "f", flows: [{ name: "f", main: "codex", pools: [{ name: "p", providers: ["grok"], decider: "lead" }] }] });
  const POOL = { flow: LED.flows[0]?.id, pool: LED.flows[0]?.pools[0]?.id };
  const TASK = { ...POOL, id: "a", rootId: "a", parentId: null, from: "lead", fromSource: "codex", project: "shop", state: "done", failure: null, decision: null, returned: false, rounds: 0, endedAt: START };
  const OPEN = { ...TASK, state: "working", endedAt: null };
  const CHANGE = { ...TASK, decision: "wait" };
  const { alerts, decisions } = MESSAGES.en;
  const REPORT = `report: ${alerts.report}`;
  const WAITS = `change: ${decisions.wait}`;
  const REMINDER = `reminder: ${alerts.reminder}: ${decisions.wait}`;

  function board() {
    let now = START;
    let next = notices(() => now);
    return {
      see: (lead: string | null, ...tasks: object[]) => {
        const sessions = lead === null ? [] : [{ id: "lead", source: "codex", state: lead, quietMinutes: 0 }];
        return next({ routing: LED, sessions, approvals: [], tasks } as unknown as AppState, "en").map(({ kind, body }) => `${kind}: ${body}`);
      },
      skip: (minutes: number) => {
        now += minutes * MINUTE;
      },
      restart: () => {
        next = notices(() => now);
      },
    };
  }

  it("is announced once when the lead left before it read the report", () => {
    const { see, skip } = board();
    see("working", OPEN);
    expect(see("working", TASK)).toEqual([]);
    expect(see(null, TASK)).toEqual([REPORT]);
    skip(60);
    expect(see(null, TASK)).toEqual([]);
    expect(see("idle", TASK)).toEqual([]);
  });

  it("is not announced when the lead left after it read the report", () => {
    const { see } = board();
    see("working", OPEN);
    expect(see("working", { ...TASK, returned: true })).toEqual([]);
    expect(see(null, { ...TASK, returned: true })).toEqual([]);
  });

  it.each([["before", false], ["after", true]])("asks once for a decision and reminds once when the lead left %s reading", (_when, returned) => {
    const { see, skip } = board();
    const change = { ...CHANGE, returned };
    see("working", OPEN);
    expect(see("working", change)).toEqual([]);
    skip(30);
    expect(see(null, change)).toEqual([WAITS]);
    skip(14);
    expect(see(null, change)).toEqual([]);
    skip(1);
    expect(see(null, change)).toEqual([REMINDER]);
    skip(60);
    expect(see(null, change)).toEqual([]);
  });

  it("asks and reminds again in the next round", () => {
    const { see, skip } = board();
    see(null, OPEN);
    for (const rounds of [0, 1]) {
      expect(see(null, { ...OPEN, rounds })).toEqual([]);
      expect(see(null, { ...CHANGE, rounds })).toEqual([WAITS]);
      skip(15);
      expect(see(null, { ...CHANGE, rounds })).toEqual([REMINDER]);
    }
  });

  it("stays quiet while the lead is present and works", () => {
    const { see, skip } = board();
    see("working", OPEN);
    for (const returned of [false, true]) {
      expect(see("working", { ...CHANGE, returned }, { ...TASK, id: "b", rootId: "b", returned })).toEqual([]);
      skip(20);
    }
    expect(see("working", { ...CHANGE, returned: true })).toEqual([]);
  });

  it("does not repeat a notice when the lead comes back, and reminds only while it is away", () => {
    const { see, skip } = board();
    see("working", OPEN);
    expect(see(null, CHANGE)).toEqual([WAITS]);
    skip(20);
    expect(see("working", CHANGE)).toEqual([]);
    expect(see("idle", CHANGE)).toEqual([]);
    expect(see(null, CHANGE)).toEqual([REMINDER]);
    expect(see("working", CHANGE)).toEqual([]);
    expect(see(null, CHANGE)).toEqual([]);
  });

  it("says nothing more once the user decided about the change", () => {
    const { see } = board();
    see(null, OPEN);
    expect(see(null, CHANGE)).toEqual([WAITS]);
    expect(see(null, { ...CHANGE, decision: "accept" })).toEqual([]);
    expect(see(null, { ...CHANGE, decision: "accept" })).toEqual([]);
  });

  it.each(["working", "idle"])("says nothing more in the round when the lead comes back %s after the decision and leaves again", (lead) => {
    const { see } = board();
    const accepted = { ...CHANGE, decision: "accept" };
    see(null, OPEN);
    expect(see(null, CHANGE)).toEqual([WAITS]);
    expect(see(null, accepted)).toEqual([]);
    expect(see(lead, accepted)).toEqual([]);
    expect(see(null, accepted)).toEqual([]);
    expect(see(null, { ...CHANGE, rounds: 1 })).toEqual([WAITS]);
  });

  it("says nothing more when the lead is back before the decision and leaves after it", () => {
    const { see } = board();
    const accepted = { ...CHANGE, decision: "accept" };
    see(null, OPEN);
    expect(see(null, CHANGE)).toEqual([WAITS]);
    expect(see("idle", accepted)).toEqual([]);
    expect(see(null, accepted)).toEqual([]);
  });

  it("still tells about the unread report of a lead that stayed and went idle after the user decided", () => {
    const next = notices(() => START);
    const see = (lead: string, task: object) =>
      next({ routing: USER_DECIDES, sessions: [{ id: "lead", source: "codex", state: lead, quietMinutes: 0 }], approvals: [], tasks: [{ ...task, ...PLACE }] } as unknown as AppState, "en").map(({ kind }) => kind);
    see("working", OPEN);
    expect(see("working", CHANGE)).toEqual(["change"]);
    expect(see("working", { ...CHANGE, decision: "accept" })).toEqual([]);
    expect(see("idle", { ...CHANGE, decision: "accept" })).toEqual(["report"]);
  });

  it("says nothing about a task that was called off when its lead left, unless it left a change", () => {
    const { see } = board();
    see("working", OPEN);
    expect(see(null, { ...TASK, state: "failed", failure: "closed" })).toEqual([]);
    expect(see(null, { ...CHANGE, state: "failed", failure: "closed" })).toEqual([WAITS]);
  });

  it("follows the lead of the whole task for a part", () => {
    const { see } = board();
    const root = { ...TASK, returned: true };
    const part = { ...TASK, id: "b", parentId: "a", from: "background:a" };
    const change = { ...part, id: "c", decision: "wait", returned: true };
    see("working", OPEN);
    expect(see("working", root, part, change)).toEqual([]);
    expect(see(null, root, part, change)).toEqual([REPORT, WAITS]);
    expect(see(null, root, part, change)).toEqual([]);
  });

  it("says nothing old at the first pass after a start and still reminds in time", () => {
    const { see, skip, restart } = board();
    const unread = { ...TASK, id: "b", rootId: "b" };
    skip(5);
    expect(see(null, CHANGE, unread)).toEqual([]);
    skip(9);
    expect(see(null, CHANGE, unread)).toEqual([]);
    skip(1);
    expect(see(null, CHANGE, unread)).toEqual([REMINDER]);
    restart();
    expect(see(null, CHANGE, unread)).toEqual([]);
    skip(60);
    expect(see(null, CHANGE, unread)).toEqual([]);
  });

  it.each(["en", "pl"] as const)("keeps the text, paths and notes out of the outside message, in %s", (lang) => {
    const hidden = "secret";
    const next = notices();
    const secrets = { title: hidden, text: hidden, brief: hidden, notes: hidden, place: hidden, cwd: hidden, result: hidden };
    const state = (...tasks: object[]) => ({ routing: LED, sessions: [], approvals: [], tasks }) as unknown as AppState;
    next(state(), lang);
    const found = next(state({ ...TASK, ...secrets }, { ...CHANGE, ...secrets, id: "b", rootId: "b" }), lang);
    expect(found.map(({ message }) => message)).toEqual([
      { title: "Whipster", kind: "report", text: `shop: ${MESSAGES[lang].alerts.report}` },
      { title: "Whipster", kind: "change", text: `shop: ${MESSAGES[lang].decisions.wait}` },
    ]);
  });
});

describe("silence and long waits", () => {
  const MINUTE = 60_000;
  const { silent, waiting, overdue, error, limit } = MESSAGES.en.alerts;

  function desk() {
    const settings = parseSettings({});
    const written = new Map<string, Written>();
    const seen: string[] = [];
    let now = 1000;
    let next = notices();
    const read = () => {
      const state = { ...supervisor.snapshot(), routing: parseRouting({}), tasks: [] } as unknown as AppState;
      seen.push(...next(state, "en").map(({ body }) => body));
    };
    const supervisor: Supervisor = new Supervisor({ settings: () => settings, onChange: read, onCount: () => undefined, now: () => now, waitMs: 50 });
    const skip = (minutes: number) => {
      now += minutes * MINUTE;
      supervisor.refresh((path) => written.get(path));
    };
    read();
    return {
      supervisor,
      skip,
      fire: async (name: string, id = "s", error = "") => {
        const event = normalize("claude", "claude-desktop", { hook_event_name: name, session_id: id, cwd: "C:/work", transcript_path: `/${id}`, error });
        if (event === null) {
          throw new Error("event not recognised");
        }
        await supervisor.handle(event);
      },
      pass: (minutes: number) => {
        for (let passed = 0; passed < minutes; passed += 1) {
          skip(1);
        }
      },
      write: (size = now) => written.set("/s", { size, at: now }),
      restart: () => {
        next = notices();
        read();
      },
      take: () => seen.splice(0),
    };
  }

  it("tells once about each period of silence", async () => {
    const { fire, pass, write, take } = desk();
    await fire("UserPromptSubmit");
    pass(9);
    expect(take()).toEqual([]);
    pass(1);
    expect(take()).toEqual([silent]);
    pass(60);
    expect(take()).toEqual([]);
    write();
    pass(9);
    expect(take()).toEqual([]);
    pass(1);
    expect(take()).toEqual([silent]);
    await fire("UserPromptSubmit");
    pass(10);
    expect(take()).toEqual([silent]);
  });

  it("does not take a long command that writes progress for silence", async () => {
    const { fire, pass, write, take } = desk();
    await fire("UserPromptSubmit");
    for (let round = 0; round < 10; round += 1) {
      pass(8);
      write();
    }
    expect(take()).toEqual([]);
  });

  it("reminds once about a session that waits, and again only after new activity", async () => {
    const { fire, pass, take } = desk();
    await fire("Notification");
    pass(14);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
    pass(60);
    expect(take()).toEqual([]);
    await fire("UserPromptSubmit");
    await fire("Notification");
    pass(14);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });

  it("does not remind while the transcript of a waiting session grows", async () => {
    const { fire, pass, write, take } = desk();
    await fire("Notification");
    pass(10);
    write();
    pass(14);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });

  it("reminds about an error, but not about a limit", async () => {
    const { fire, pass, take } = desk();
    await fire("StopFailure", "a", "server_error");
    await fire("StopFailure", "b", "rate_limit");
    pass(30);
    expect(take()).toEqual([error, limit, overdue]);
  });

  it("does not remind about a limit when an ordinary notification follows the stop", async () => {
    const { fire, pass, take } = desk();
    await fire("StopFailure", "s", "rate_limit");
    await fire("Notification");
    pass(30);
    expect(take()).toEqual([limit]);
  });

  it("does not remind early after a short sleep", async () => {
    const { supervisor, fire, pass, skip, take } = desk();
    await fire("Notification");
    pass(14);
    supervisor.suspend();
    skip(1);
    supervisor.resume();
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });

  it("sends nothing old at the start of the program", async () => {
    const { fire, pass, restart, take } = desk();
    await fire("UserPromptSubmit", "a");
    await fire("Notification", "b");
    pass(20);
    take();
    restart();
    pass(20);
    expect(take()).toEqual([]);
    await fire("UserPromptSubmit", "a");
    pass(10);
    expect(take()).toEqual([silent]);
  });

  it("sends nothing about a session that ended, was closed or finished", async () => {
    const { supervisor, fire, pass, take } = desk();
    await Promise.all(["ended", "closed", "finished"].map((id) => fire("UserPromptSubmit", id)));
    await fire("Notification", "asked");
    pass(9);
    expect(take()).toEqual([waiting]);
    await fire("SessionEnd", "ended");
    await fire("SessionEnd", "asked");
    await fire("Stop", "finished");
    supervisor.forget("claude-desktop:closed");
    pass(60);
    expect(take()).toEqual([]);
  });

  it("sends one notification per session when several go quiet at once", async () => {
    const { fire, pass, take } = desk();
    await Promise.all(["a", "b", "c"].map((id) => fire("UserPromptSubmit", id)));
    pass(60);
    expect(take()).toEqual([silent, silent, silent]);
  });

  it("does not count the time the computer slept", async () => {
    const { fire, pass, skip, take } = desk();
    await fire("UserPromptSubmit", "a");
    await fire("Notification", "b");
    pass(5);
    skip(600);
    expect(take()).toEqual([waiting]);
    pass(5);
    expect(take()).toEqual([silent]);
    pass(5);
    expect(take()).toEqual([overdue]);
  });

  it.each([4, -4])("sends nothing right after a gap of %i minutes in the clock", async (gap) => {
    const { fire, pass, skip, take } = desk();
    await fire("UserPromptSubmit", "a");
    await fire("Notification", "b");
    pass(9);
    skip(gap);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([silent]);
    pass(4);
    skip(gap);
    expect(take()).toEqual([]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });

  it("counts on when the transcript is touched without new content", async () => {
    const { fire, pass, write, take } = desk();
    await fire("Notification");
    write(100);
    pass(10);
    write(100);
    pass(5);
    expect(take()).toEqual([waiting, overdue]);
  });

  it.each([["grew", 101], ["was replaced by a smaller one", 99]])("starts the count again when the transcript %s", async (_what, size) => {
    const { fire, pass, write, take } = desk();
    await fire("Notification");
    write(100);
    pass(10);
    write(size);
    pass(14);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });
});

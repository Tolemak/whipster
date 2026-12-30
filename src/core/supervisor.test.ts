import { afterEach, beforeEach,describe, expect, it, vi } from "vitest";
import { liveAgents } from "./live.ts";
import { normalize } from "./normalize.ts";
import { parseSettings } from "./settings.ts";
import { localReason, REFRESH_EVERY_MS, Supervisor, WHIP_PREFIX } from "./supervisor.ts";
import type { Reply, Settings, Written } from "./types.ts";

const WAIT_MS = 50;
const ID = "claude-desktop:s1";
let settings: Settings;
let now: number;
const onCount = vi.fn<(counter: string, amount: number) => void>();
let supervisor: Supervisor;

function fire(name: string, extra: object = {}, entrypoint = "claude-desktop", signal?: AbortSignal): Promise<Reply> {
  const payload = { hook_event_name: name, session_id: "s1", cwd: "C:/work/app", ...extra };
  const event = normalize("claude", entrypoint, payload);
  if (event === null) {
    throw new Error("event not recognised");
  }
  return supervisor.handle(event, signal);
}

const ask = (command: string, signal?: AbortSignal) =>
  fire("PermissionRequest", { tool_name: "Bash", tool_input: { command } }, "claude-desktop", signal);

const plan = (...statuses: string[]) =>
  fire("PostToolUse", {
    tool_name: "TodoWrite",
    tool_input: { todos: statuses.map((status, index) => ({ content: `step ${index + 1}`, status })) },
  });

const session = () => supervisor.snapshot().sessions.find(({ id }) => id === ID);

beforeEach(() => {
  settings = parseSettings({});
  now = 1000;
  onCount.mockClear();
  supervisor = new Supervisor({ settings: () => settings, onChange: vi.fn<() => void>(), onCount, now: () => now, waitMs: WAIT_MS });
});

describe("approvals", () => {
  it("allows a listed command at once", async () => {
    expect(await ask("npm test")).toEqual({ type: "allow" });
    expect(supervisor.snapshot().approvals).toEqual([]);
  });

  it.each([
    ["allow", "allow"],
    ["deny", "deny"],
    ["pass", "none"],
  ] as const)("waits for the user and returns %s", async (choice, type) => {
    const reply = ask("npm install x");
    const [approval] = supervisor.snapshot().approvals;
    expect(approval?.detail).toBe("npm install x");
    expect(session()?.state).toBe("waiting");
    supervisor.decide(approval?.id ?? "", choice);
    expect((await reply).type).toBe(type);
    expect(supervisor.snapshot().approvals).toEqual([]);
  });

  it("hands the prompt back to the tool on timeout", async () => {
    expect(await ask("npm install x")).toEqual({ type: "none" });
  });

  it("drops the prompt when the tool hangs up", async () => {
    const gone = new AbortController();
    const reply = ask("npm install x", gone.signal);
    gone.abort();
    expect(await reply).toEqual({ type: "none" });
    expect(await ask("npm install x", gone.signal)).toEqual({ type: "none" });
  });

  it("without a window allows what the rules allow and denies the rest at once", async () => {
    supervisor = new Supervisor({ settings: () => settings, onChange: vi.fn<() => void>(), onCount, now: () => now, waitMs: 60_000, headless: true });
    expect(await ask("npm test")).toEqual({ type: "allow" });
    const reply = await ask("npm install x");
    expect(reply).toMatchObject({ type: "deny", message: expect.stringMatching(/without a window.+The user has not refused it/u) });
    expect(supervisor.snapshot().approvals).toEqual([]);
    expect(session()?.state).toBe("working");
    expect(onCount).toHaveBeenCalledWith("denied", 1);
  });

  it("without a window tells the router that nobody can answer, and counts no refusal by the user", async () => {
    supervisor = new Supervisor({ settings: () => settings, onChange: vi.fn<() => void>(), onCount, now: () => now, waitMs: 60_000, headless: true });
    await fire("UserPromptSubmit");
    const current = session();
    expect(current === undefined ? null : await supervisor.confirm(current, { toolName: "send_task", detail: "x", remembers: false }, 60_000)).toBe("nobody");
    expect(supervisor.snapshot().approvals).toEqual([]);
    expect(session()?.state).toBe("working");
    expect(onCount).not.toHaveBeenCalled();
  });

  it("tells a question that ran out of time from one that was withdrawn", async () => {
    await fire("UserPromptSubmit");
    const question = { toolName: "send_task", detail: "x", remembers: false };
    expect(await supervisor.confirm(session()!, question, 1)).toBe("expired");
    const gone = new AbortController();
    const answer = supervisor.confirm(session()!, question, 60_000, gone.signal);
    gone.abort();
    expect(await answer).toBe("withdrawn");
  });

  it("asks for a background agent without listing it as a session", async () => {
    const guest = {
      id: "background:1", source: "codex", cwd: "C:/work", state: "working", tasks: [], whips: 0, armed: false, lastSeen: now, transcript: "", quietMinutes: 0,
    } as const;
    const answer = supervisor.confirm(guest, { toolName: "send_task", detail: "x", remembers: false }, 60_000);
    expect(supervisor.snapshot().sessions).toEqual([]);
    const [approval] = supervisor.snapshot().approvals;
    expect(approval).toMatchObject({ sessionId: "background:1" });
    supervisor.decide(approval?.id ?? "", "allow");
    expect(await answer).toBe("allow");
    expect(supervisor.snapshot().sessions).toEqual([]);
  });

  it("shows the panel the whole role of a passed task, however long", async () => {
    await fire("UserPromptSubmit");
    const role = { name: "example-role", text: "x".repeat(5000) };
    const answer = supervisor.confirm(session()!, { toolName: "send_task", detail: "x", remembers: false, role }, 60_000);
    const [approval] = supervisor.snapshot().approvals;
    expect(approval?.role).toEqual(role);
    supervisor.decide(approval?.id ?? "", "allow");
    expect(await answer).toBe("allow");
  });

  it("ignores a decision for an unknown request", () => {
    expect(() => supervisor.decide("nope", "allow")).not.toThrow();
  });

  it("stays out of other tools, other folders and the user's own questions", async () => {
    const input = { tool_name: "Bash", tool_input: { command: "npm test" } };
    expect(await fire("PermissionRequest", input, "cli")).toEqual({ type: "none" });
    expect(await fire("PermissionRequest", { tool_name: "AskUserQuestion" })).toEqual({ type: "none" });
    settings = parseSettings({ folders: ["C:/elsewhere"] });
    expect(await ask("npm test")).toEqual({ type: "none" });
  });

  it("shows other tool input as JSON and cuts it when long", async () => {
    const reply = fire("PermissionRequest", { tool_name: "Write", tool_input: { content: "x".repeat(3000) } });
    expect(supervisor.snapshot().approvals[0]?.detail).toMatch(/\[\+\d+\]$/u);
    await reply;
  });
});

describe("when the numbers or the panel cannot be updated", () => {
  const fail = () => {
    throw new Error("ENOSPC: no space left on device");
  };
  let onChange: () => void;

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    onChange = () => {};
    supervisor = new Supervisor({ settings: () => settings, onChange: () => onChange(), onCount: fail, now: () => now, waitMs: WAIT_MS });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["allow", "deny"] as const)("still hands over the decision %s", async (choice) => {
    const reply = ask("npm install x");
    expect(() => supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", choice)).not.toThrow();
    expect((await reply).type).toBe(choice);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("ENOSPC"));
  });

  it("still allows a listed command, cracks the whip and keeps the finished steps", async () => {
    expect(await ask("npm test")).toEqual({ type: "allow" });
    await plan("pending", "pending");
    expect((await fire("Stop", { last_assistant_message: "Done for now." })).type).toBe("continue");
    await plan("completed", "pending");
    expect(session()?.tasks[0]?.status).toBe("done");
  });

  it("still denies at once without a window", async () => {
    supervisor = new Supervisor({ settings: () => settings, onChange: fail, onCount: fail, now: () => now, waitMs: 60_000, headless: true });
    expect((await ask("npm install x")).type).toBe("deny");
  });

  it("still hands over a decision when the panel cannot be told", async () => {
    const reply = ask("npm install x");
    onChange = fail;
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "allow");
    expect(await reply).toEqual({ type: "allow" });
  });

  it("still hands over a report when the panel cannot be told", async () => {
    supervisor = new Supervisor({ settings: () => settings, onChange: fail, onCount: fail, now: () => now, waitMs: WAIT_MS, handOver: () => "report" });
    expect(await fire("Stop")).toEqual({ type: "continue", reason: "report" });
  });
});

describe("whip", () => {
  it("pushes the agent on while steps are open, up to the limit", async () => {
    await plan("completed", "pending");
    const first = await fire("Stop", { last_assistant_message: "Done for now." });
    expect(first).toMatchObject({ type: "continue" });
    expect(first.type === "continue" && first.reason).toContain(`${WHIP_PREFIX} 1 planned step(s)`);
    expect(first.type === "continue" && first.reason).toContain("- step 2");
    await fire("UserPromptSubmit", { from_whipster: true });
    await ask("npm test");
    expect((await fire("Stop")).type).toBe("continue");
    await ask("npm test");
    expect((await fire("Stop")).type).toBe("continue");
    await ask("npm test");
    expect(await fire("Stop")).toEqual({ type: "none" });
    expect(session()?.state).toBe("idle");
    expect(session()?.whips).toBe(3);
    await fire("UserPromptSubmit");
    expect(session()?.whips).toBe(0);
    expect((await fire("Stop", { last_assistant_message: "Done for now." })).type).toBe("continue");
  });

  it("reminds a waiting agent once, then only after it asks for approval or changes the plan", async () => {
    await plan("completed", "pending");
    const denied = ask("npm install x");
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "deny");
    await denied;
    const first = await fire("Stop", { last_assistant_message: "Czekam na Twoją decyzję." });
    expect(first.type === "continue" && first.reason).toContain("1 planned step(s) still open");
    await fire("UserPromptSubmit", { from_whipster: true });
    expect(await fire("Stop", { last_assistant_message: "I will wait for your decision." })).toEqual({ type: "none" });
    expect(await fire("Stop", { last_assistant_message: "Je reste en attente." })).toEqual({ type: "none" });
    expect(session()).toMatchObject({ whips: 1, state: "idle" });
    await fire("PermissionRequest", { agent_id: "child", tool_name: "Bash", tool_input: { command: "npm test" } });
    expect(await fire("Stop", { last_assistant_message: "Still waiting." })).toEqual({ type: "none" });
    await ask("npm test");
    expect((await fire("Stop", { last_assistant_message: "Still waiting." })).type).toBe("continue");
    expect(await fire("Stop", { last_assistant_message: "Still waiting." })).toEqual({ type: "none" });
    await plan("completed", "pending");
    expect((await fire("Stop", { last_assistant_message: "One step remains." })).type).toBe("continue");
  });

  it.each([
    ["a question", { last_assistant_message: "Shall I go on? " }],
    ["a question and then options", { last_assistant_message: "Which name should I keep?\n\n- old\n- new" }],
    ["a numbered question and then options", { last_assistant_message: "Which name should I keep?\n\n1. old\n2. new" }],
    ["a question and then a quote", { last_assistant_message: "Should I wait for you?\n\n\"The choice is yours.\"" }],
    ["a question and then a quoted line", { last_assistant_message: "Should I wait for you?\n\n> The choice is yours." }],
    ["a question before the end of the paragraph", { last_assistant_message: "Which name should I keep? The choices are:\n- old\n- new" }],
    ["a doubled question mark", { last_assistant_message: "Shall I go on??" }],
    ["a doubled question mark before a note", { last_assistant_message: "Shall I go on?? One step is left." }],
    ["a question that trails off", { last_assistant_message: "Shall I go on?..." }],
    ["a question that names a path", { last_assistant_message: "Should I open src/app.ts?" }],
    ["plan mode", { permission_mode: "plan" }],
    ["background work", { background_tasks: [{ id: "1" }] }],
    ["a subagent", { agent_id: "a1" }],
  ])("leaves the agent alone after %s", async (_name, extra) => {
    await plan("pending");
    expect(await fire("Stop", extra)).toEqual({ type: "none" });
  });

  it("does nothing without open steps", async () => {
    await plan("completed", "in_progress");
    expect(await fire("Stop")).toEqual({ type: "none" });
  });

  it("still reminds when a list follows a statement", async () => {
    await plan("pending");
    const note = "The open step is still there.\n\n- old name\n- new name";
    expect((await fire("Stop", { last_assistant_message: note })).type).toBe("continue");
  });

  it("still reminds when a question mark belongs only to code or a link", async () => {
    await plan("pending");
    const link = "See /api/search?q=1 and https://example.com/search?";
    expect((await fire("Stop", { last_assistant_message: link })).type).toBe("continue");
    await ask("npm test");
    const code = "The value is items?.at(0) ?? none.\n\n```ts\nconst url = \"https://ex.test/a?b=1\";\n```\n\nLeft the check as `ready?`.";
    expect((await fire("Stop", { last_assistant_message: code })).type).toBe("continue");
  });

  it("still cracks on request after the agent has gone quiet", async () => {
    await plan("pending");
    expect((await fire("Stop", { last_assistant_message: "Waiting." })).type).toBe("continue");
    expect(await fire("Stop", { last_assistant_message: "Nadal czekam." })).toEqual({ type: "none" });
    expect(supervisor.whip(ID)).toBe(true);
    expect((await fire("Stop", { last_assistant_message: "Nadal czekam." })).type).toBe("continue");
    expect(session()?.whips).toBe(2);
  });

  it("reminds again after a long turn, because the hooks do not report every tool", async () => {
    await plan("pending");
    expect((await fire("Stop")).type).toBe("continue");
    now += 59_000;
    expect(await fire("Stop")).toEqual({ type: "none" });
    now += 1000;
    expect((await fire("Stop")).type).toBe("continue");
  });

  it("strikes once when the user arms it", async () => {
    settings = parseSettings({ whipMode: "manual" });
    await plan("pending");
    expect(await fire("Stop")).toEqual({ type: "none" });
    expect(supervisor.whip(ID)).toBe(true);
    expect(session()?.armed).toBe(true);
    expect((await fire("Stop")).type).toBe("continue");
    expect(await fire("Stop")).toEqual({ type: "none" });
    expect(supervisor.snapshot().cracks).toBe(1);
  });

  it("can be disarmed and refuses sources that are switched off", async () => {
    await fire("SessionStart");
    supervisor.whip(ID);
    supervisor.whip(ID);
    expect(session()?.armed).toBe(false);
    expect(supervisor.snapshot()).toMatchObject({ cracks: 1, whipped: ID });
    await fire("SessionStart", {}, "cli");
    expect(supervisor.whip("claude-cli:s1")).toBe(false);
    expect(supervisor.whip("missing")).toBe(false);
  });

  it("names the reason when armed without a plan", async () => {
    await fire("SessionStart");
    supervisor.whip(ID);
    const reply = await fire("Stop");
    expect(reply.type === "continue" && reply.reason).toContain("wants you to keep going");
  });
});

describe("shift counters", () => {
  it("reports approvals, cracks and tasks finished after a crack", async () => {
    await ask("npm test");
    const reply = ask("npm install x");
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "deny");
    await reply;
    await plan("completed", "pending", "pending");
    await fire("Stop");
    await plan("completed", "completed", "completed");
    expect(onCount.mock.calls).toEqual([
      ["auto", 1],
      ["denied", 1],
      ["whips", 1],
      ["delivered", 2],
    ]);
  });
});

describe("silence", () => {
  const MINUTE = 60_000;

  it("flags a working agent whose transcript stopped growing", async () => {
    await fire("UserPromptSubmit", { transcript_path: "/log" });
    now += 12 * MINUTE;
    supervisor.refresh(() => undefined);
    expect(session()?.quietMinutes).toBe(12);
    supervisor.refresh(() => ({ size: 1, at: now - MINUTE }));
    expect(session()?.quietMinutes).toBe(0);
    await fire("UserPromptSubmit");
    expect(session()).toMatchObject({ quietMinutes: 0, transcript: "/log" });
  });

  it("takes a growing transcript of a waiting session as activity, not as silence", async () => {
    await fire("Notification", { transcript_path: "/log" });
    now += 30 * MINUTE;
    supervisor.refresh(() => ({ size: 1, at: now - 12 * MINUTE }));
    expect(session()).toMatchObject({ state: "waiting", lastSeen: now - 12 * MINUTE, quietMinutes: 0 });
  });

  it("ignores finished agents and tools without a transcript", async () => {
    await fire("UserPromptSubmit");
    now += 30 * MINUTE;
    supervisor.refresh(() => undefined);
    expect(session()?.quietMinutes).toBe(0);
    await fire("Stop", { transcript_path: "/log" });
    now += 30 * MINUTE;
    supervisor.refresh(() => undefined);
    expect(session()?.quietMinutes).toBe(0);
  });
});

describe("subagents", () => {
  const screen = vi.fn<() => Promise<string | null>>();
  const spawn = (extra: object = {}, type = "Explore") =>
    fire("PreToolUse", { tool_name: "Agent", tool_input: { prompt: "look", subagent_type: type }, ...extra });

  const keepLocal = vi.fn<(session: unknown, reason: string) => void>();

  beforeEach(() => {
    screen.mockReset().mockResolvedValue("use send_task");
    keepLocal.mockReset();
    supervisor = new Supervisor({ settings: () => settings, onChange: vi.fn<() => void>(), onCount, now: () => now, waitMs: WAIT_MS, screen, keepLocal });
  });

  it("lets one start that says why it stays local, and records the reason", async () => {
    const prompt = "Backtest the grid.\nWHIPSTER:LOCAL:  needs var/ data and the project venv\nThen report.";
    expect(await spawn({ tool_input: { prompt, subagent_type: "Explore" } })).toEqual({ type: "none" });
    expect(keepLocal).toHaveBeenCalledWith(expect.objectContaining({ id: ID }), "needs var/ data and the project venv");
    expect(await spawn({ tool_input: { prompt: "whipster:local:   \nlook" } })).toEqual({ type: "block", reason: `${WHIP_PREFIX} use send_task` });
    screen.mockResolvedValue(null);
    expect(await spawn({ tool_input: { prompt: "whipster:local: no need" } })).toEqual({ type: "none" });
    expect(keepLocal).toHaveBeenCalledTimes(1);
  });

  it("finds the reason anywhere in the request", () => {
    expect(localReason({ script: "x", args: [{ note: "whipster:local: shell and network" }] })).toBe("shell and network");
    expect(localReason({ prompt: "plain" })).toBeNull();
    expect(localReason(null)).toBeNull();
  });

  it("asks the router before one starts", async () => {
    expect(await spawn()).toEqual({ type: "block", reason: `${WHIP_PREFIX} use send_task` });
    expect(session()?.state).toBe("working");
    screen.mockResolvedValue(null);
    expect(await spawn()).toEqual({ type: "none" });
  });

  it("leaves the user's own kinds and nested ones alone", async () => {
    settings = parseSettings({ ownAgents: ["browser", "ops"] });
    expect(await spawn({}, "ops")).toEqual({ type: "none" });
    expect(await spawn({ agent_id: "a" })).toEqual({ type: "none" });
    expect(screen).not.toHaveBeenCalled();
  });
});

describe("sessions", () => {
  it("ignores a subagent's plan and marks a waiting session", async () => {
    await fire("PostToolUse", { agent_id: "a", tool_name: "TodoWrite", tool_input: { todos: [{ status: "pending" }] } });
    await fire("Notification");
    expect(session()).toMatchObject({ state: "waiting", cwd: "C:/work/app" });
    expect(session()?.tasks ?? []).toEqual([]);
  });

  it("forgets ended and stale sessions", async () => {
    await fire("SessionStart");
    await fire("SessionEnd");
    expect(session()).toBeUndefined();
    await fire("SessionStart");
    now += 13 * 60 * 60 * 1000;
    await fire("SessionStart", { session_id: "s2" });
    supervisor.refresh(() => undefined);
    expect(supervisor.snapshot().sessions.map(({ id }) => id)).toEqual(["claude-desktop:s2"]);
  });
});

describe("inactivity", () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const STEP = 2 * MINUTE;
  const alive = new Set<string>();
  const tasked = new Set<string>();
  const onForget = vi.fn<(id: string) => void>();
  const other = () => supervisor.snapshot().sessions.find(({ id }) => id === "claude-desktop:s2");

  function pass(time: number, writtenAt: () => Written | undefined = () => undefined): void {
    for (let passed = 0; passed < time; passed += STEP) {
      now += STEP;
      supervisor.refresh(writtenAt);
    }
  }

  beforeEach(() => {
    alive.clear();
    tasked.clear();
    onForget.mockClear();
    supervisor = new Supervisor({
      settings: () => settings,
      onChange: vi.fn<() => void>(),
      onCount,
      now: () => now,
      waitMs: WAIT_MS,
      isAlive: (id) => alive.has(id),
      hasTask: (id) => tasked.has(id),
      onForget,
    });
  });

  it.each(["UserPromptSubmit", "Notification", "Stop"])("marks a session inactive after two hours and forgets it after twelve, with no end event after %s", async (last) => {
    await fire(last);
    pass(2 * HOUR - STEP);
    expect(session()?.inactive).toBe(false);
    pass(STEP);
    expect(session()?.inactive).toBe(true);
    pass(10 * HOUR - STEP);
    expect(session()?.inactive).toBe(true);
    expect(onForget).not.toHaveBeenCalled();
    pass(STEP);
    expect(session()).toBeUndefined();
    expect(onForget.mock.calls).toEqual([[ID]]);
  });

  it("keeps an agent that works long and quietly while its process runs", async () => {
    alive.add(ID);
    await fire("UserPromptSubmit");
    pass(20 * HOUR);
    expect(session()).toMatchObject({ state: "working", inactive: false });
    alive.delete(ID);
    pass(STEP);
    expect(session()).toBeUndefined();
  });

  it("keeps a session whose task runs, until the task ends", async () => {
    tasked.add(ID);
    await fire("Stop");
    pass(3 * HOUR);
    expect(session()?.inactive).toBe(false);
    tasked.clear();
    pass(STEP);
    expect(session()?.inactive).toBe(true);
  });

  it("keeps a session whose transcript still grows", async () => {
    await fire("UserPromptSubmit", { transcript_path: "/log" });
    pass(20 * HOUR, () => ({ size: now, at: now - MINUTE }));
    expect(session()).toMatchObject({ inactive: false, quietMinutes: 0 });
  });

  it("keeps a session that waits for an answer in the panel", async () => {
    await fire("UserPromptSubmit");
    const answer = supervisor.confirm(session()!, { toolName: "send_task", detail: "x", remembers: false }, 60_000);
    pass(3 * HOUR);
    expect(session()).toMatchObject({ state: "waiting", inactive: false });
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "allow");
    expect(await answer).toBe("allow");
  });

  it("hides a finished session of an open program, but does not forget it", async () => {
    alive.add(ID);
    await fire("Stop");
    pass(20 * HOUR);
    expect(session()?.inactive).toBe(true);
    await fire("UserPromptSubmit");
    expect(session()?.inactive).toBe(false);
  });

  it("does not count the time the computer slept against an agent at work, only against a finished one", async () => {
    await fire("UserPromptSubmit", { transcript_path: "/log" });
    await fire("Stop", { session_id: "s2" });
    pass(HOUR);
    now += 8 * HOUR;
    supervisor.refresh(() => undefined);
    expect(session()).toMatchObject({ inactive: false, quietMinutes: 60 });
    expect(other()?.inactive).toBe(true);
    now += 14 * HOUR;
    supervisor.refresh(() => undefined);
    expect(session()?.inactive).toBe(false);
    expect(other()).toBeUndefined();
    pass(2 * HOUR);
    expect(session()?.inactive).toBe(true);
    now += 8 * HOUR;
    supervisor.refresh(() => undefined);
    expect(session()?.inactive).toBe(true);
  });

  it("keeps a silent session with an open task for a day, then lets the task end", async () => {
    tasked.add(ID);
    await fire("UserPromptSubmit");
    pass(24 * HOUR - STEP);
    expect(session()?.inactive).toBe(false);
    expect(onForget).not.toHaveBeenCalled();
    pass(STEP);
    expect(session()).toBeUndefined();
    expect(onForget.mock.calls).toEqual([[ID]]);
  });

  it("never forgets a session while a request waits for an answer", async () => {
    await fire("UserPromptSubmit");
    const answer = supervisor.confirm(session()!, { toolName: "send_task", detail: "x", remembers: false }, 60_000);
    pass(30 * HOUR);
    expect(session()).toMatchObject({ state: "waiting", inactive: false });
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "allow");
    expect(await answer).toBe("allow");
  });

  it("adds up the quiet time between sleeps", async () => {
    await fire("UserPromptSubmit");
    for (let round = 0; round < 3; round += 1) {
      pass(32 * MINUTE);
      now += 8 * HOUR;
      supervisor.refresh(() => undefined);
    }
    pass(22 * MINUTE);
    expect(session()?.inactive).toBe(false);
    pass(STEP);
    expect(session()?.inactive).toBe(true);
  });

  it("counts a gap of a few checks, but not a longer one", async () => {
    await fire("UserPromptSubmit", { transcript_path: "/log" });
    pass(10 * MINUTE);
    now += 4 * REFRESH_EVERY_MS;
    supervisor.refresh(() => undefined);
    expect(session()?.quietMinutes).toBe(12);
    now += 4 * REFRESH_EVERY_MS + 1;
    supervisor.refresh(() => undefined);
    expect(session()?.quietMinutes).toBe(12);
  });

  describe("with the sleep reported by the system", () => {
    const SECOND = 1000;
    const quiet = () => session()?.quietMinutes;
    const refreshAfter = (time: number) => {
      now += time;
      supervisor.refresh(() => undefined);
    };
    const sleep = (time: number) => {
      supervisor.suspend();
      now += time;
      supervisor.resume();
    };

    beforeEach(async () => {
      await fire("UserPromptSubmit", { transcript_path: "/log" });
      pass(10 * MINUTE);
    });

    it("does not count sleeps shorter than the gap", () => {
      for (let round = 0; round < 5; round += 1) {
        sleep(90 * SECOND);
        refreshAfter(10 * SECOND);
      }
      expect(quiet()).toBe(10);
      refreshAfter(10 * SECOND);
      expect(quiet()).toBe(11);
    });

    it("counts the time awake around a long sleep", () => {
      now += 30 * SECOND;
      sleep(8 * HOUR);
      refreshAfter(30 * SECOND);
      expect(quiet()).toBe(11);
    });

    it("adds up two sleeps between checks", () => {
      sleep(40 * SECOND);
      now += 30 * SECOND;
      sleep(40 * SECOND);
      refreshAfter(29 * SECOND);
      expect(quiet()).toBe(10);
      refreshAfter(SECOND);
      expect(quiet()).toBe(11);
    });

    it("does not take a sleep before the last event out of the time after it", async () => {
      sleep(MINUTE);
      await fire("UserPromptSubmit");
      refreshAfter(MINUTE);
      pass(8 * MINUTE);
      expect(quiet()).toBe(0);
      refreshAfter(MINUTE);
      expect(quiet()).toBe(10);
    });

    it("takes out the sleep when a check comes before the resume", () => {
      now += 30 * SECOND;
      supervisor.suspend();
      refreshAfter(SECOND);
      refreshAfter(100 * SECOND);
      now += SECOND;
      supervisor.resume();
      refreshAfter(28 * SECOND);
      expect(quiet()).toBe(10);
      refreshAfter(2 * SECOND);
      expect(quiet()).toBe(11);
    });

    it("counts a suspend or a resume that comes twice once", () => {
      supervisor.suspend();
      now += 50 * SECOND;
      supervisor.suspend();
      now += 50 * SECOND;
      supervisor.resume();
      now += 10 * SECOND;
      supervisor.resume();
      refreshAfter(49 * SECOND);
      expect(quiet()).toBe(10);
      refreshAfter(SECOND);
      expect(quiet()).toBe(11);
    });

    it("ignores a resume alone and leaves a long gap to the fallback", () => {
      now += MINUTE;
      supervisor.resume();
      refreshAfter(0);
      expect(quiet()).toBe(11);
      now += 8 * HOUR;
      supervisor.resume();
      refreshAfter(0);
      expect(quiet()).toBe(11);
    });

    it("counts again from the third check after a suspend alone", () => {
      supervisor.suspend();
      refreshAfter(MINUTE);
      refreshAfter(MINUTE);
      expect(quiet()).toBe(10);
      refreshAfter(MINUTE);
      expect(quiet()).toBe(11);
      supervisor.resume();
      refreshAfter(MINUTE);
      expect(quiet()).toBe(12);
    });

    it("counts nothing when the clock goes back during the sleep", () => {
      sleep(-HOUR);
      refreshAfter(SECOND);
      expect(quiet()).toBe(10);
      refreshAfter(MINUTE);
      expect(quiet()).toBe(11);
    });

    it("still counts the sleep against a finished session", async () => {
      await fire("Stop");
      sleep(2 * HOUR);
      refreshAfter(0);
      expect(session()?.inactive).toBe(true);
    });
  });

  it("forgets a dead session whose transcript is only touched", async () => {
    await fire("UserPromptSubmit", { transcript_path: "/log" });
    supervisor.refresh(() => ({ size: 1, at: now }));
    pass(12 * HOUR, () => ({ size: 1, at: now }));
    expect(session()).toBeUndefined();
  });

  it("does not count sleep against a session that holds a task", async () => {
    tasked.add(ID);
    await fire("Stop");
    pass(HOUR);
    now += 60 * HOUR;
    supervisor.refresh(() => undefined);
    expect(session()?.inactive).toBe(false);
  });

  it.each([10, 20])("counts a transcript written at hour %i once when the clock goes back from hour 10 to 5", async (hour) => {
    const writtenAt = () => ({ size: 1, at: hour * HOUR });
    now = 10 * HOUR;
    await fire("UserPromptSubmit", { transcript_path: "/log" });
    supervisor.refresh(writtenAt);
    now -= 5 * HOUR;
    supervisor.refresh(writtenAt);
    pass(2 * HOUR - STEP, writtenAt);
    expect(session()?.inactive).toBe(false);
    pass(STEP, writtenAt);
    expect(session()?.inactive).toBe(true);
  });

  it("puts the session whose transcript grew last first", async () => {
    await fire("UserPromptSubmit", { transcript_path: "/log" });
    now += MINUTE;
    await fire("UserPromptSubmit", { transcript_path: "/other", session_id: "s2" });
    const order = () => liveAgents(supervisor.snapshot().sessions, []).groups.map((group) => group.session.id);
    expect(order()).toEqual(["claude-desktop:s2", ID]);
    now += 2 * MINUTE;
    const written = now - MINUTE;
    supervisor.refresh((path) => (path === "/log" ? { size: 1, at: written } : undefined));
    expect(order()).toEqual([ID, "claude-desktop:s2"]);
    expect(session()?.lastSeen).toBe(written);
  });

  it("still hides a finished session after the clock was set back", async () => {
    now = 10 * HOUR;
    await fire("Stop");
    supervisor.refresh(() => undefined);
    now -= 5 * HOUR;
    supervisor.refresh(() => undefined);
    expect(session()).toMatchObject({ lastSeen: now, inactive: false });
    pass(2 * HOUR);
    expect(session()?.inactive).toBe(true);
  });

  it("counts a call to the router as activity", async () => {
    await fire("Stop");
    pass(3 * HOUR);
    const seen = supervisor.notice(session()!);
    expect(seen).toMatchObject({ lastSeen: now, inactive: false });
    expect(session()).toEqual(seen);
    supervisor.forget(ID);
    supervisor.notice(seen);
    expect(session()).toBeUndefined();
  });
});

describe("a session out of its limit", () => {
  const spent = (resetsAt: number) => ({ claude: { remaining: 0, at: 1000, windows: [{ label: "session", remaining: 0, resetsAt }] } });

  it("waits until the reset, and a late event of a subagent changes nothing", async () => {
    await fire("StopFailure", { error: "rate_limit" });
    await fire("Stop", { agent_id: "child" });
    expect(supervisor.checkLimits(spent(5000))).toHaveLength(1);
    expect(supervisor.checkLimits(spent(5000))).toEqual([]);
    expect(session()).toMatchObject({ state: "waiting", failure: "limit", limit: { until: 5000, isBack: false } });
    now = 5000;
    expect(supervisor.checkLimits({}).map(({ limit }) => limit?.isBack)).toEqual([true]);
    expect(supervisor.checkLimits({})).toEqual([]);
  });

  it("is forgotten once the user resumes before the reset", async () => {
    await fire("StopFailure", { error: "rate_limit" });
    supervisor.checkLimits(spent(5000));
    await fire("UserPromptSubmit");
    now = 6000;
    expect(supervisor.checkLimits(spent(5000))).toEqual([]);
    expect(session()?.limit).toBeUndefined();
  });

  it.each(["Notification", "SessionStart"])("keeps waiting after a passive %s", async (event) => {
    await fire("StopFailure", { error: "rate_limit" });
    supervisor.checkLimits(spent(5000));
    now = 2000;
    await fire(event);
    expect(session()).toMatchObject({ state: "waiting", failure: "limit", limit: { since: 1000, until: 5000, isBack: false } });
    now = 5000;
    expect(supervisor.checkLimits({}).map(({ limit }) => limit?.isBack)).toEqual([true]);
  });

  it.each([
    ["a prompt", "UserPromptSubmit", {}],
    ["a change of the plan", "PostToolUse", { tool_name: "TodoWrite", tool_input: { todos: [] } }],
    ["a new subagent", "PreToolUse", { tool_name: "Agent" }],
    ["an allowed command", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm test" } }],
    ["a question left to the tool", "PermissionRequest", { tool_name: "AskUserQuestion" }],
    ["the end of a turn", "Stop", {}],
  ])("stops waiting after %s", async (_name, event, extra) => {
    await fire("StopFailure", { error: "rate_limit" });
    await fire(event, extra);
    expect(session()?.failure).toBeUndefined();
    expect(session()?.limit).toBeUndefined();
  });

  it("keeps waiting when a question that was open at the stop expires", async () => {
    await fire("UserPromptSubmit");
    const answer = supervisor.confirm(session()!, { toolName: "send_task", detail: "x", remembers: false }, 1);
    await fire("StopFailure", { error: "rate_limit" });
    expect(await answer).toBe("expired");
    expect(session()).toMatchObject({ state: "waiting", failure: "limit", limit: { since: 1000 } });
  });

  it("stops waiting when the user answers a question that was open at the stop", async () => {
    await fire("UserPromptSubmit");
    const answer = supervisor.confirm(session()!, { toolName: "send_task", detail: "x", remembers: false }, 60_000);
    await fire("StopFailure", { error: "rate_limit" });
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "allow");
    expect(await answer).toBe("allow");
    expect(session()?.state).toBe("working");
    expect(session()?.limit).toBeUndefined();
  });

  it("follows two sessions on their own", async () => {
    await fire("StopFailure", { error: "rate_limit" });
    await fire("StopFailure", { error: "rate_limit", session_id: "s2" });
    expect(supervisor.checkLimits(spent(5000))).toHaveLength(2);
    await fire("UserPromptSubmit");
    now = 5000;
    expect(supervisor.checkLimits({}).map(({ id }) => id)).toEqual(["claude-desktop:s2"]);
  });

  it("stays among the active sessions until the limit is back", async () => {
    await fire("StopFailure", { error: "rate_limit" });
    supervisor.checkLimits(spent(4 * 3_600_000));
    supervisor.refresh(() => undefined);
    now = 3 * 3_600_000;
    supervisor.refresh(() => undefined);
    expect(session()?.inactive).toBe(false);
  });
});

it.each([["server_error", "error"], ["rate_limit", "limit"]])("waits after %s until the next prompt", async (error, failure) => {
  await fire("StopFailure", { error });
  expect(session()).toMatchObject({ state: "waiting", failure });
  await fire("UserPromptSubmit");
  expect(session()?.failure).toBeUndefined();
});

it.each([
  ["a notification", "Notification", {}],
  ["a new start", "SessionStart", {}],
  ["a question left to the tool", "PermissionRequest", { tool_name: "AskUserQuestion" }],
  ["an approval that expires", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm install x" } }],
  ["a step of a subagent", "PostToolUse", { tool_name: "TodoWrite", tool_input: { todos: [] }, agent_id: "child" }],
  ["the end of a subagent", "Stop", { agent_id: "child" }],
])("forgets the failure after %s", async (_name, event, extra) => {
  await fire("StopFailure", { error: "server_error" });
  await fire(event, extra);
  expect(session()?.state).toBe("waiting");
  expect(session()?.failure).toBeUndefined();
});

it.each(["allow", "deny"] as const)("forgets a failure that came during an approval once the user chooses %s", async (choice) => {
  const reply = ask("npm install x");
  await fire("StopFailure", { error: "server_error" });
  expect(session()?.failure).toBe("error");
  supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", choice);
  await reply;
  expect(session()?.state).toBe("working");
  expect(session()?.failure).toBeUndefined();
});

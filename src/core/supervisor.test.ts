import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalize } from "./normalize.ts";
import { parseSettings } from "./settings.ts";
import { localReason, Supervisor, WHIP_PREFIX } from "./supervisor.ts";
import type { Reply, Settings } from "./types.ts";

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
    expect(reply).toMatchObject({ type: "deny", message: expect.stringContaining("without a window") });
    expect(supervisor.snapshot().approvals).toEqual([]);
    expect(session()?.state).toBe("working");
    expect(onCount).toHaveBeenCalledWith("denied", 1);
    const current = session();
    expect(current === undefined ? null : await supervisor.confirm(current, { toolName: "send_task", detail: "x", remembers: false }, 60_000)).toBe("deny");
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

describe("whip", () => {
  it("pushes the agent on while steps are open, up to the limit", async () => {
    await plan("completed", "pending");
    const first = await fire("Stop", { last_assistant_message: "Done for now." });
    expect(first).toMatchObject({ type: "continue" });
    expect(first.type === "continue" && first.reason).toContain(`${WHIP_PREFIX} 1 planned step(s)`);
    expect(first.type === "continue" && first.reason).toContain("- step 2");
    await fire("UserPromptSubmit", { from_whipster: true });
    await fire("Stop");
    await fire("Stop");
    expect(await fire("Stop")).toEqual({ type: "none" });
    expect(session()?.state).toBe("idle");
    await fire("UserPromptSubmit");
    expect(session()?.whips).toBe(0);
  });

  it.each([
    ["a question", { last_assistant_message: "Shall I go on? " }],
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
    supervisor.refresh(() => now - MINUTE);
    expect(session()?.quietMinutes).toBe(0);
    supervisor.refresh(() => 0);
    expect(session()?.quietMinutes).toBe(12);
    await fire("UserPromptSubmit");
    expect(session()).toMatchObject({ quietMinutes: 0, transcript: "/log" });
  });

  it("ignores finished agents and tools without a transcript", async () => {
    await fire("UserPromptSubmit");
    now += 30 * MINUTE;
    supervisor.refresh(() => 0);
    expect(session()?.quietMinutes).toBe(0);
    await fire("Stop", { transcript_path: "/log" });
    now += 30 * MINUTE;
    supervisor.refresh(() => 0);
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
    expect(supervisor.snapshot().sessions.map(({ id }) => id)).toEqual(["claude-desktop:s2"]);
  });
});

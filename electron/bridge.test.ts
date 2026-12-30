import manifest from "../package.json" with { type: "json" };
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseRouting } from "../src/core/flow.ts";
import { currentLimits } from "../src/core/limits.ts";
import { Router, type RouterOptions } from "../src/core/router.ts";
import { asArray, asObject } from "../src/core/json.ts";
import { OVERRIDE_LIMIT, TEXT_LIMIT } from "../src/core/ledger.ts";
import { isInside } from "../src/core/policy.ts";
import { parseSettings } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import { CLIENTS, type Client } from "../src/core/types.ts";
import {
  configPath,
  connect,
  connectAll,
  connections,
  disconnect,
  NO_NODE,
  routerCommand,
  routerConnections,
  runCommand,
  upgradeHooks,
  type Places,
} from "./integrations.ts";
import { createBridgeServer, dropSession, forgetClosed, listen, screenSpawn } from "./server.ts";
import { keeper, readJson, writeJson } from "./store.ts";
import { SessionWindows, type Run } from "./windows.ts";
import { makeHome, removeHome } from "./test-home.ts";
import { repoOfWorktree } from "./worktree.ts";

const TOKEN = "test-token";
const BRIDGE_HASH = createHash("sha256").update(readFileSync(resolve("bridge/whipster-mcp.mjs"))).digest("hex");
let home: string;
let places: Places;
let server: Server;
let port: number;
let supervisor: Supervisor;
let router: Router;
let windows: SessionWindows;
const onTurnEnd = vi.fn<(client: Client, hitLimit: boolean) => void>();
const FLOW = {
  active: "f",
  flows: [
    {
      id: "f",
      main: "claude-desktop",
      pools: [{ id: "p", name: "menu work", providers: ["grok"] }],
    },
  ],
};
const ONLY_CALLER = `${process.pid} 1 node.exe\r\n`;
const UNLISTED_PID = "1";
const listProcesses = vi.fn<Run>(() => Promise.resolve(ONLY_CALLER));
const launch = vi.fn<RouterOptions["launch"]>(() => () => {});
let routing: object;
let inScope: RouterOptions["inScope"];
let skew = 0;

function runHook(client: string, payload: object, env: Record<string, string> = {}): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [resolve("bridge/whipster-hook.mjs"), client], {
      env: { ...process.env, WHIPSTER_HOME: home, CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_PID: UNLISTED_PID, GROK_SESSION_ID: "", ...env },
    });
    let output = "";
    child.stdout.on("data", (data: Buffer) => {
      output += data.toString();
    });
    child.on("error", fail);
    child.on("close", (code) => done(code === 0 ? output : `exit ${code}`));
    child.stdin.end(JSON.stringify({ session_id: "s", cwd: "/work", ...payload }));
  });
}

function status(path: string, headers: Record<string, string>, method = "POST", body = "{}"): Promise<number> {
  return new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      res.resume();
      done(res.statusCode ?? 0);
    });
    req.on("error", fail);
    req.end(body);
  });
}

beforeEach(async () => {
  vi.stubEnv("WHIPSTER_RUN", undefined);
  vi.stubEnv("WHIPSTER_DELEGATE", undefined);
  vi.stubEnv("WHIPSTER_RUN_TOKEN", undefined);
  launch.mockClear();
  skew = 0;
  routing = FLOW;
  inScope = () => true;
  listProcesses.mockImplementation(() => Promise.resolve(ONLY_CALLER));
  home = makeHome("bridge");
  places = { home, data: home, bridge: resolve("bridge") };
  supervisor = new Supervisor({
    settings: () => parseSettings({ sources: { codex: { approve: true, whip: true }, grok: { whip: true } } }),
    onChange: vi.fn<() => void>(),
    onCount: vi.fn<() => void>(),
    now: () => Date.now() + skew,
    waitMs: 5000,
    screen: (session) => screenSpawn(session, { windows, router }),
    handOver: (session, lastMessage, waits) => router.onStop(session, lastMessage, waits),
    isAlive: (id) => windows.isTracked(id),
    hasTask: (id) => router.hasTask(id),
    onForget: (id) => dropSession(id, { windows, router }),
  });
  router = new Router({
    routing: () => parseRouting(routing),
    limits: () => currentLimits({}, {}, 0),
    sessions: () => supervisor.snapshot().sessions,
    inScope: (session) => inScope(session),
    repoOf: repoOfWorktree,
    findCommit: (_folder, commit) => Promise.resolve(commit),
    realPath: (path) => path,
    confirm: (session, { title, ...asked }, signal) => supervisor.confirm(session, { toolName: title, ...asked }, 20_000, signal),
    isKnownCheck: () => false,
    rememberCheck: () => {},
    readChange: () => Promise.resolve({ seal: "", text: "" }),
    settle: () => Promise.resolve(""),
    now: Date.now,
    onChange: keeper(join(home, "tasks.json"), () => router.saved()),
    canLaunch: () => true,
    runners: () => ({ codex: { read: ["own"], run: [], edit: ["own"], report: [] } }),
    launch,
    waitMs: () => 5000,
  });
  windows = new SessionWindows("win32", listProcesses);
  vi.spyOn(windows, "hosts").mockResolvedValue(true);
  server = createBridgeServer({ supervisor, windows, router, token: TOKEN, bridgeHash: BRIDGE_HASH, onTurnEnd });
  port = await listen(server);
  writeJson(join(home, "bridge.json"), { port, token: TOKEN });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  server.closeAllConnections();
  server.close();
  await removeHome(home);
});

describe("hook bridge", () => {
  const safe = { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "npm test" } };

  it.each(["claude", "codex"])("answers a safe request from %s", async (client) => {
    expect(JSON.parse(await runHook(client, safe))).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    });
  });

  it("looks up the process behind a new session once", async () => {
    listProcesses.mockClear();
    await runHook("codex", { hook_event_name: "SessionStart" });
    await runHook("codex", { hook_event_name: "UserPromptSubmit" });
    expect(listProcesses).toHaveBeenCalledTimes(1);
  });

  it("notices that Claude ran out of its limit", async () => {
    onTurnEnd.mockClear();
    await runHook("claude", { hook_event_name: "StopFailure", error: "server_error" });
    expect(supervisor.snapshot().sessions[0]).toMatchObject({ state: "waiting", failure: "error" });
    await runHook("claude", { hook_event_name: "StopFailure", error: "rate_limit" });
    expect(supervisor.snapshot().sessions[0]).toMatchObject({ state: "waiting", failure: "limit" });
    await runHook("claude", { hook_event_name: "Stop" });
    expect(onTurnEnd.mock.calls).toEqual([["claude", false], ["claude", true], ["claude", false]]);
    expect(supervisor.snapshot().sessions[0]?.state).toBe("idle");
  });

  it("asks for a new reading only once the stop is recorded", async () => {
    const recorded: boolean[] = [];
    onTurnEnd.mockImplementationOnce(() => {
      recorded.push(supervisor.snapshot().sessions[0]?.limit !== undefined);
    });
    await runHook("claude", { hook_event_name: "StopFailure", error: "rate_limit" });
    expect(recorded).toEqual([true]);
  });

  it("ends the task of an agent that ran out of its limit", async () => {
    const limitHit = vi.spyOn(router, "limitHit");
    await runHook("claude", { hook_event_name: "StopFailure", error: "rate_limit" });
    expect(supervisor.snapshot().sessions[0]).toMatchObject({ state: "waiting", failure: "limit" });
    expect(limitHit).toHaveBeenCalledWith("claude-desktop:s");
  });

  it("makes Grok continue with its plan", async () => {
    const todos = [{ content: "test it", status: "pending" }];
    await runHook("grok", { hook_event_name: "PostToolUse", tool_name: "TodoWrite", tool_input: { todos } });
    expect(JSON.parse(await runHook("grok", { hook_event_name: "Stop" }))).toMatchObject({ decision: "block" });
  });

  it("keeps the prompt text out and spots its own message", async () => {
    const handle = vi.spyOn(supervisor, "handle");
    await runHook("claude", { hook_event_name: "UserPromptSubmit", prompt: "Whipster: private words" });
    expect(handle.mock.calls[0]?.[0].fromWhipster).toBe(true);
    expect(JSON.stringify(handle.mock.calls)).not.toContain("private words");
  });

  it("skips Claude hooks that Grok loads", async () => {
    expect(await runHook("claude", safe, { GROK_SESSION_ID: "g" })).toBe("");
    expect(supervisor.snapshot().sessions).toEqual([]);
  });

  it("stays silent when the app is closed or never ran", async () => {
    server.closeAllConnections();
    await new Promise((done) => {
      server.close(done);
    });
    expect(await runHook("claude", safe)).toBe("");
    await removeHome(join(home, "bridge.json"));
    expect(await runHook("claude", safe)).toBe("");
  });

  it("rejects strangers, web pages and bad input", async () => {
    const authorization = `Bearer ${TOKEN}`;
    expect(await status("/hook/claude", {})).toBe(401);
    expect(await status("/hook/claude", { authorization: "Bearer wrong-tokn" })).toBe(401);
    expect(await status("/hook/claude", { authorization, origin: "https://example.com" })).toBe(401);
    expect(await status("/hook/unknown", { authorization })).toBe(404);
    expect(await status("/hook/claude", { authorization }, "PUT")).toBe(404);
    expect(await status("/hook/claude", { authorization }, "POST", "{")).toBe(400);
    expect(await status("/hook/claude", { authorization })).toBe(200);
  });
});

describe("router over MCP", () => {
  function open(client: string, env: Record<string, string> = {}, cwd = home) {
    const child = spawn(process.execPath, [resolve("bridge/whipster-mcp.mjs"), client], {
      cwd,
      env: { ...process.env, WHIPSTER_HOME: home, HOME: home, USERPROFILE: home, GROK_SESSION_ID: "", ...env },
    });
    const replies: Record<string, unknown>[] = [];
    const output = createInterface({ input: child.stdout }).on("line", (line) => replies.push(JSON.parse(line) as Record<string, unknown>));
    const closed = new Promise<void>((done, fail) => {
      child.on("error", fail);
      child.on("close", () => done());
    });
    const say = (line: unknown) => child.stdin.write(`${typeof line === "string" ? line : JSON.stringify(line)}\n`);
    const end = () => {
      child.stdin.end();
      return closed;
    };
    return { replies, output, closed, say, end };
  }

  async function speak(client: string, lines: readonly unknown[], env: Record<string, string> = {}, cwd = home): Promise<Record<string, unknown>[]> {
    const { replies, output, closed, say, end } = open(client, env, cwd);
    const expected = lines.filter((line) => typeof line === "string" || asObject(line).id !== undefined).length;
    output.on("line", () => {
      if (replies.length === expected) {
        void end();
      }
    });
    lines.forEach((line) => say(line));
    await closed;
    return replies;
  }
  const call = (name: string, args: object = {}) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

  it("speaks the protocol", async () => {
    const replies = await speak("claude", [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list" },
      { id: 3, method: "toString" },
      "{",
    ]);
    expect(replies).toHaveLength(4);
    expect(replies.find(({ id }) => id === 1)).toMatchObject({ result: { protocolVersion: "2025-03-26", serverInfo: { version: manifest.version } } });
    expect(JSON.stringify(replies.find(({ id }) => id === 1))).toContain("call list_agents before you start");
    expect(JSON.stringify(replies)).toContain("send_task");
    expect(replies.find(({ id }) => id === 2)).toMatchObject({
      result: { tools: expect.arrayContaining([expect.objectContaining({ name: "decide_change", inputSchema: expect.objectContaining({ required: ["id", "verdict"], properties: expect.objectContaining({ seal: expect.objectContaining({ type: "string" }), override: expect.objectContaining({ type: "string" }) }) }) })]) },
    });
    expect(replies.find(({ id }) => id === 2)).toMatchObject({
      result: { tools: expect.arrayContaining([expect.objectContaining({ name: "read_change", inputSchema: expect.objectContaining({ required: ["id"], properties: { id: expect.anything(), file: expect.anything(), offset: expect.objectContaining({ type: "integer" }) } }) })]) },
    });
    expect(replies.find(({ id }) => id === 2)).toMatchObject({
      result: { tools: expect.arrayContaining([expect.objectContaining({ name: "send_task", inputSchema: expect.objectContaining({ required: ["task"], properties: expect.objectContaining({ commit: expect.objectContaining({ type: "string" }), title: { type: "string", maxLength: 80, description: expect.stringContaining("Always give it") } }) }) })]) },
    });
    expect(replies.find(({ id }) => id === 3)).toMatchObject({ error: { code: -32601 } });
    expect(replies.find(({ id }) => id === null)).toMatchObject({ error: { code: -32700 } });
  });

  it("names the same length limits as the router", async () => {
    const [reply] = await speak("claude", [{ id: 1, method: "tools/list" }]);
    const tools = asArray(asObject(reply?.result).tools).map(asObject);
    const field = (tool: string, name: string) => asObject(asObject(tools.find((item) => item.name === tool)?.inputSchema).properties)[name];
    const text = { maxLength: TEXT_LIMIT, description: expect.stringContaining(`at most ${TEXT_LIMIT} characters`) };
    expect(field("send_task", "later")).toMatchObject({ type: "boolean" });
    expect(field("send_task", "task")).toMatchObject(text);
    expect(field("decide_change", "notes")).toMatchObject(text);
    expect(field("decide_change", "override")).toMatchObject({ maxLength: OVERRIDE_LIMIT });
    expect(field("send_task", "prepare")).toMatchObject({ type: "string", maxLength: 200, description: expect.stringMatching(/^Only with check: .+at most 200 characters.+before the agent starts/u) });
  });

  it("passes an approved task from Claude to Grok and saves the lead's rating when Grok disconnects", async () => {
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
    await runHook("grok", { hook_event_name: "UserPromptSubmit", cwd: home, session_id: "g" });
    const sent = speak("claude", [call("send_task", { kind: "menu work", title: "Menu", task: "Build the menu" })]);
    await vi.waitFor(() => expect(supervisor.snapshot().approvals).toHaveLength(1), 20_000);
    const [approval] = supervisor.snapshot().approvals;
    expect(approval).toMatchObject({ detail: "Build the menu", handover: true });
    supervisor.decide(approval?.id ?? "", "allow");
    expect(JSON.stringify(await sent)).toContain("Task 1 is waiting for grok");
    const stop = await runHook("grok", { hook_event_name: "Stop", cwd: home, session_id: "g" });
    expect(stop).toContain("Build the menu");
    await runHook("grok", { hook_event_name: "SessionEnd", cwd: home, session_id: "g" });
    expect(router.snapshot()[0]?.state).toBe("failed");
    const rating = { outcome: "abandoned", cause: "environment", note: "Session closed" };
    const rated = await speak("claude", [call("rate_task", { id: "1", ...rating })]);
    expect(rated[0]).toMatchObject({ result: { isError: false, content: [{ text: "Task 1 rated abandoned." }] } });
    expect(readJson(join(home, "tasks.json"))).toMatchObject({ tasks: [{ id: "1", state: "failed", rating }] });
  });

  it("tells the sender that Whipster closed while the approval was open, and that it is not running afterwards", async () => {
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
    await runHook("grok", { hook_event_name: "UserPromptSubmit", cwd: home, session_id: "g" });
    const send = () => speak("claude", [call("send_task", { kind: "menu work", task: "Build the menu" })]);
    const sent = send();
    await vi.waitFor(() => expect(supervisor.snapshot().approvals).toHaveLength(1), 20_000);
    server.close();
    server.closeAllConnections();
    expect((await sent)[0]).toMatchObject({ result: { isError: true, content: [{ text: "Whipster was closed before it answered. This is not a refusal by the user. Try again when Whipster runs." }] } });
    expect((await send())[0]).toMatchObject({ result: { isError: true, content: [{ text: "Whipster is not running." }] } });
  });

  describe("when the client cancels a call", () => {
    const cancel = (requestId: unknown) => ({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId, reason: "Esc" } });
    const asks = (id: unknown, name: string, args: object = {}) => ({ ...call(name, args), id });
    const task = { kind: "menu work", task: "Build the menu" };
    const sessionOf = (source: string) => {
      const found = supervisor.snapshot().sessions.find((session) => session.source === source);
      if (found === undefined) {
        throw new Error(`no session of ${source}`);
      }
      return found;
    };
    const useOpenPool = () => {
      routing = { active: "f", flows: [{ id: "f", main: "claude-desktop", pools: [{ id: "p", name: "menu work", providers: ["grok"], ask: false }] }] };
    };

    beforeEach(async () => {
      await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
      await runHook("grok", { hook_event_name: "UserPromptSubmit", cwd: home, session_id: "g" });
    });

    it.each([[7, "7"], ["7", 7]])("leaves the report of a wait with id %j for the end of the turn, and does not mix it up with %j", async (id, other) => {
      useOpenPool();
      await router.call(sessionOf("claude-desktop"), "send_task", task);
      const calls = vi.spyOn(router, "call");
      const bridge = open("claude");
      bridge.say(asks(id, "wait_for_result", { id: "1" }));
      await vi.waitFor(() => expect(calls).toHaveBeenCalledTimes(1), 20_000);
      [other, "unknown", undefined].forEach((wrong) => bridge.say(cancel(wrong)));
      bridge.say({ method: "notifications/cancelled" });
      bridge.say({ id: "still open", method: "ping" });
      await vi.waitFor(() => expect(bridge.replies).toHaveLength(1), 20_000);
      expect(calls.mock.calls[0]?.[3]?.aborted).toBe(false);
      bridge.say(cancel(id));
      bridge.say(cancel(id));
      await calls.mock.results[0]?.value;
      expect(calls.mock.calls[0]?.[3]?.aborted).toBe(true);
      await router.call(sessionOf("grok"), "wait_for_task", {});
      await router.call(sessionOf("grok"), "finish_task", { report: "The menu is built" });
      expect(router.snapshot()[0]).toMatchObject({ state: "done", returned: false });
      expect(await runHook("claude", { hook_event_name: "Stop", cwd: home })).toContain("The menu is built");
      await bridge.end();
      expect(bridge.replies.map((reply) => reply.id)).toEqual(["still open"]);
    });

    it("leaves a task that comes after a cancelled wait_for_task in the queue", async () => {
      useOpenPool();
      const calls = vi.spyOn(router, "call");
      const bridge = open("grok");
      bridge.say(asks(1, "wait_for_task"));
      await vi.waitFor(() => expect(calls).toHaveBeenCalledTimes(1), 20_000);
      bridge.say(cancel(1));
      await calls.mock.results[0]?.value;
      expect(calls.mock.calls[0]?.[3]?.aborted).toBe(true);
      await router.call(sessionOf("claude-desktop"), "send_task", task);
      expect(router.snapshot()[0]?.state).toBe("queued");
      expect(await runHook("grok", { hook_event_name: "Stop", cwd: home, session_id: "g" })).toContain("Build the menu");
      await bridge.end();
      expect(bridge.replies).toEqual([]);
    });

    it("withdraws a task that still waits for the approval", async () => {
      const calls = vi.spyOn(router, "call");
      const bridge = open("claude");
      bridge.say(asks(1, "send_task", task));
      await vi.waitFor(() => expect(supervisor.snapshot().approvals).toHaveLength(1), 20_000);
      bridge.say(cancel(1));
      expect(await calls.mock.results[0]?.value).toMatchObject({ error: true, text: expect.stringContaining("was withdrawn") });
      expect(supervisor.snapshot().approvals).toEqual([]);
      expect(router.snapshot()).toEqual([]);
      await bridge.end();
      expect(bridge.replies).toEqual([]);
    });

    it("ignores a cancel that comes after the answer, also twice, and takes the same id again", async () => {
      useOpenPool();
      const bridge = open("claude");
      const count = (length: number) => vi.waitFor(() => expect(bridge.replies).toHaveLength(length), 20_000);
      bridge.say(asks(1, "send_task", task));
      await count(1);
      bridge.say(cancel(1));
      bridge.say(cancel(1));
      bridge.say(asks(1, "list_agents"));
      await count(2);
      await bridge.end();
      expect(router.snapshot()).toMatchObject([{ id: "1", state: "queued" }]);
      expect(JSON.stringify(bridge.replies[1])).toContain("You are claude-desktop");
    });

    it("ends the open calls when the client closes its side", async () => {
      useOpenPool();
      await router.call(sessionOf("claude-desktop"), "send_task", task);
      const calls = vi.spyOn(router, "call");
      const bridge = open("claude");
      bridge.say(asks(1, "wait_for_result", { id: "1" }));
      bridge.say(asks(2, "wait_for_result", { id: "1" }));
      await vi.waitFor(() => expect(calls).toHaveBeenCalledTimes(2), 20_000);
      await bridge.end();
      await Promise.all(calls.mock.results.map(({ value }) => value as Promise<unknown>));
      expect(calls.mock.calls.map(([, , , signal]) => signal?.aborted)).toEqual([true, true]);
      expect(bridge.replies).toEqual([]);
    });
  });

  it("keeps Claude's subagent back until the router cannot help", async () => {
    const start = { hook_event_name: "PreToolUse", cwd: home, tool_name: "Agent", tool_input: { prompt: "x", subagent_type: "Explore" } };
    expect(await runHook("claude", start)).toBe("");
    await runHook("grok", { hookEventName: "x", hook_event_name: "UserPromptSubmit", cwd: home, session_id: undefined, sessionId: "g" });
    expect(JSON.parse(await runHook("claude", start))).toMatchObject({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("menu work: grok") },
    });
    expect(await runHook("claude", start, { WHIPSTER_RUN: "1" })).toBe("");
    vi.mocked(windows.hosts).mockResolvedValueOnce(false);
    expect(await runHook("claude", start)).toBe("");
    const sent = speak("claude", [call("send_task", { kind: "menu work", task: "Build the menu" })]);
    await vi.waitFor(() => expect(supervisor.snapshot().approvals).toHaveLength(1), 20_000);
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "deny");
    expect(JSON.stringify(await sent)).toContain("did not approve");
    expect(await runHook("claude", start)).toBe("");
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
    expect(await runHook("claude", start)).toContain("deny");
    expect(await runHook("claude", { ...start, subagentType: "explore" })).toBe("");
    expect(await runHook("claude", { ...start, tool_name: "Workflow", tool_input: { script: "x" } })).toContain("deny");
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home, session_id: "twin" });
    expect(JSON.stringify(await speak("claude", [call("send_task", { kind: "menu work", task: "x" })]))).toContain("cannot tell");
    expect(await runHook("claude", start)).toBe("");
  });

  it("drops a session whose program was closed without a word, and its tasks", async () => {
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
    await runHook("grok", { hook_event_name: "UserPromptSubmit", cwd: home, session_id: "g" });
    const sent = speak("claude", [call("send_task", { kind: "menu work", task: "Build the menu" })]);
    await vi.waitFor(() => expect(supervisor.snapshot().approvals).toHaveLength(1), 20_000);
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "allow");
    await sent;
    vi.spyOn(windows, "isClosed").mockImplementation((id) => id === "grok:g");
    forgetClosed({ supervisor, windows, router });
    expect(supervisor.snapshot().sessions.map(({ source }) => source)).toEqual(["claude-desktop"]);
    expect(router.snapshot()[0]?.state).toBe("failed");
  });

  it("closes the task of a session that ended without a word and whose program is not known", async () => {
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
    await runHook("grok", { hook_event_name: "UserPromptSubmit", cwd: home, session_id: "g" });
    const sent = speak("claude", [call("send_task", { kind: "menu work", task: "Build the menu" })]);
    await vi.waitFor(() => expect(supervisor.snapshot().approvals).toHaveLength(1), 20_000);
    supervisor.decide(supervisor.snapshot().approvals[0]?.id ?? "", "allow");
    await sent;
    skew = 13 * 60 * 60_000;
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
    expect(router.snapshot()[0]?.state).toBe("queued");
    supervisor.refresh(() => undefined);
    expect(supervisor.snapshot().sessions.map(({ source }) => source)).toEqual(["claude-desktop"]);
    expect(router.snapshot()[0]).toMatchObject({ state: "failed", failure: "closed" });
  });

  it("forgets the process of a session that ended, was closed or went silent", async () => {
    const start = (id: string) => runHook("claude", { hook_event_name: "SessionStart", session_id: id }, { CLAUDE_PID: "5" });
    listProcesses.mockResolvedValue("5 1 claude.exe\r\n");
    const running = vi.spyOn(process, "kill").mockReturnValue(true);
    const isTracked = (id: string) => windows.isTracked(`claude-desktop:${id}`);
    try {
      await start("ended");
      await start("closed");
      await start("silent");
      expect(["ended", "closed", "silent"].map(isTracked)).toEqual([true, true, true]);
      await runHook("claude", { hook_event_name: "SessionEnd", session_id: "ended" }, { CLAUDE_PID: "5" });
      const isClosed = vi.spyOn(windows, "isClosed").mockImplementation((id) => id === "claude-desktop:closed");
      forgetClosed({ supervisor, windows, router });
      isClosed.mockRestore();
      const tracked = vi.spyOn(windows, "isTracked").mockReturnValue(false);
      skew = 13 * 60 * 60_000;
      supervisor.refresh(() => undefined);
      tracked.mockRestore();
      expect(supervisor.snapshot().sessions).toEqual([]);
      expect(["ended", "closed", "silent"].map(isTracked)).toEqual([false, false, false]);
    } finally {
      running.mockRestore();
    }
  });

  it("stays away from agents that Whipster started itself", async () => {
    const env = { WHIPSTER_RUN: "1" };
    expect(JSON.stringify(await speak("claude", [call("list_agents")], env))).toContain("Do it yourself");
  });

  it("knows a run by its token alone, and only while it lasts", async () => {
    const pool = { id: "b", name: "team", providers: ["codex"], ask: false, background: true, delegate: true };
    routing = { active: "f", flows: [{ id: "f", main: "claude-desktop", pools: [pool] }] };
    const lead = {
      id: "claude-desktop:lead", source: "claude-desktop", cwd: home, state: "working", tasks: [], whips: 0, armed: false, lastSeen: 1, transcript: "", quietMinutes: 0,
    } as const;
    await router.call(lead, "send_task", { kind: "team", task: "Build the menu", delegate: true });
    const token = launch.mock.calls[0]?.[0].token ?? "";
    const env = { WHIPSTER_RUN: "1", WHIPSTER_DELEGATE: "1", WHIPSTER_RUN_TOKEN: token };
    const said = async (client: string, tool: string, extra: Record<string, string> = {}) =>
      JSON.stringify(await speak(client, [call(tool, { kind: "team", task: "x" })], { ...env, ...extra }));
    expect(await said("codex", "list_agents")).toContain("You are codex, a worker");
    expect(await said("codex", "finish_task")).toContain("Do it yourself");
    expect(supervisor.snapshot().sessions).toEqual([]);
    expect(await said("grok", "list_agents")).toContain("no longer valid");
    expect(await said("codex", "list_agents", { WHIPSTER_DELEGATE: "" })).toContain("Do it yourself");
    expect(await said("codex", "list_agents", { WHIPSTER_RUN_TOKEN: "" })).toContain("Do it yourself");
    await runHook("codex", { hook_event_name: "UserPromptSubmit", cwd: home });
    expect(await said("codex", "list_agents", { WHIPSTER_RUN_TOKEN: "0".repeat(64) })).toContain("no longer valid");
    launch.mock.calls[0]?.[1]({ failure: null, stopReason: null, report: "done", tokens: null, place: "" });
    expect(await said("codex", "list_agents")).toContain("no longer valid");
    expect(readFileSync(join(home, "tasks.json"), "utf8")).not.toContain(token);
  });

  it("lets a part read where its manager works, only within the same project", async ({ onTestFinished }) => {
    const tree = makeHome("manager");
    onTestFinished(() => removeHome(tree));
    const other = makeHome("other");
    onTestFinished(() => removeHome(other));
    const project = join(home, "shop", "api");
    const link = (folder: string, name: string) => {
      const entry = join(home, "shop", ".git", "worktrees", name);
      mkdirSync(entry, { recursive: true });
      mkdirSync(join(folder, "api"), { recursive: true });
      writeFileSync(join(folder, ".git"), `gitdir: ${entry}\n`);
      writeFileSync(join(entry, "gitdir"), `${join(folder, ".git")}\n`);
    };
    link(tree, "fix");
    link(other, "other");
    mkdirSync(join(project, "deep"), { recursive: true });
    const forged = join(home, "forged");
    mkdirSync(join(forged, "api"), { recursive: true });
    writeFileSync(join(forged, ".git"), readFileSync(join(tree, ".git")));
    const pools = [
      { id: "b", name: "team", providers: ["codex"], ask: false, background: true, delegate: true },
      { id: "c", name: "code", providers: ["grok"], ask: false, background: true },
    ];
    routing = { active: "f", flows: [{ id: "f", main: "claude-desktop", pools }] };
    const lead = {
      id: "claude-desktop:lead", source: "claude-desktop", cwd: project, state: "working", tasks: [], whips: 0, armed: false, lastSeen: 1, transcript: "", quietMinutes: 0,
    } as const;
    await router.call(lead, "send_task", { kind: "team", task: "Build the menu", delegate: true });
    const env = { WHIPSTER_RUN: "1", WHIPSTER_DELEGATE: "1", WHIPSTER_RUN_TOKEN: launch.mock.calls[0]?.[0].token ?? "" };
    const readsFrom = async (cwd: string) => {
      const at = launch.mock.calls.length;
      await speak("codex", [call("send_task", { kind: "code", task: "Review" })], env, cwd);
      const [job, finish] = launch.mock.calls[at] ?? [];
      finish?.({ failure: null, stopReason: null, report: "done", tokens: null, place: "" });
      return realpathSync.native(job?.cwd ?? "");
    };
    const real = (path: string) => realpathSync.native(path);
    expect(await readsFrom(join(tree, "api"))).toBe(real(join(tree, "api")));
    expect(await readsFrom(join(project, "deep"))).toBe(real(project));
    expect(await readsFrom(tree)).toBe(real(project));
    expect(await readsFrom(join(forged, "api"))).toBe(real(project));
    expect(await readsFrom(join(home, "shop"))).toBe(real(project));
    launch.mock.calls[0]?.[2](tree);
    expect(await readsFrom(join(tree, "api"))).toBe(real(join(tree, "api")));
    expect(await readsFrom(join(other, "api"))).toBe(real(project));
  });

  it("still sends work to another project under the opening folder after Claude moves into an external worktree", async ({ onTestFinished }) => {
    const tree = makeHome("checkout");
    onTestFinished(() => removeHome(tree));
    const entry = join(home, "shop", ".git", "worktrees", "fix");
    const folder = join(home, "menu");
    mkdirSync(entry, { recursive: true });
    mkdirSync(folder);
    writeFileSync(join(tree, ".git"), `gitdir: ${entry}\n`);
    writeFileSync(join(entry, "gitdir"), `${join(home, "bridge.json")}\n`);
    vi.spyOn(windows, "match").mockResolvedValue(["claude-desktop:s"]);
    vi.spyOn(supervisor, "confirm").mockResolvedValue("allow");
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
    await runHook("grok", { hook_event_name: "UserPromptSubmit", cwd: folder, session_id: "g" });
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: tree });
    const send = () => speak("claude", [call("send_task", { kind: "menu work", task: "Build the menu", folder })]);
    const [refused] = await send();
    expect(refused).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining("Give the full path") }] } });
    expect(router.snapshot()).toEqual([]);
    writeFileSync(join(entry, "gitdir"), `${join(tree, ".git")}\n`);
    const [reply] = await send();
    expect(reply).toMatchObject({ result: { isError: false, content: [{ text: expect.stringContaining("Task 1 is waiting for grok") }] } });
    expect(router.snapshot()).toMatchObject([{ cwd: folder, to: "grok:g", from: "claude-desktop:s" }]);
  });

  it("lets the delegate of a lead in an outside worktree send parts for that worktree but not for a neighbouring project", async ({ onTestFinished }) => {
    const tree = makeHome("outside");
    onTestFinished(() => removeHome(tree));
    const entry = join(home, "shop", ".git", "worktrees", "fix");
    const menu = join(home, "menu");
    const inner = join(tree, "api");
    [entry, menu, inner].forEach((folder) => mkdirSync(folder, { recursive: true }));
    writeFileSync(join(tree, ".git"), `gitdir: ${entry}\n`);
    writeFileSync(join(entry, "gitdir"), `${join(tree, ".git")}\n`);
    const pools = [
      { id: "b", name: "team", providers: ["codex"], ask: false, background: true, delegate: true },
      { id: "c", name: "code", providers: ["grok"], ask: false, background: true },
    ];
    routing = { active: "f", flows: [{ id: "f", main: "claude-desktop", pools }] };
    inScope = ({ cwd }) => isInside(cwd, home);
    vi.spyOn(windows, "match").mockResolvedValue(["claude-desktop:s"]);
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: tree });
    const [started] = await speak("claude", [call("send_task", { kind: "team", task: "Build the menu", delegate: true })]);
    expect(started).toMatchObject({ result: { isError: false } });
    const env = { WHIPSTER_RUN: "1", WHIPSTER_DELEGATE: "1", WHIPSTER_RUN_TOKEN: launch.mock.calls[0]?.[0].token ?? "" };
    const part = async (extra: object) => (await speak("codex", [call("send_task", { kind: "code", task: "Review", ...extra })], env, tree))[0];
    const startsIn = async (cwd: string, extra: object) => {
      expect(await part(extra)).toMatchObject({ result: { isError: false } });
      expect(router.snapshot().at(-1)).toMatchObject({ cwd, fromSource: "codex", toSource: "grok", state: "working" });
      launch.mock.calls.at(-1)?.[1]({ failure: null, stopReason: null, report: "done", tokens: null, place: "" });
    };
    await startsIn(tree, {});
    await startsIn(inner, { folder: inner });
    const refused = { result: { isError: true, content: [{ text: expect.stringContaining("Give the full path") }] } };
    const replies = await Promise.all([menu, join(home, "shop"), home].map((folder) => part({ folder })));
    expect(replies).toMatchObject([refused, refused, refused]);
    expect(router.snapshot().map(({ cwd }) => cwd)).toEqual([tree, tree, inner]);
  });

  it("does not take a session from another folder for the caller", async () => {
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: join(home, "shop") });
    expect(JSON.stringify(await speak("claude", [call("list_agents")]))).toContain("You are claude-desktop");
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: "/elsewhere" });
    expect(JSON.stringify(await speak("claude", [call("list_agents")]))).toContain("cannot tell");
  });

  it("keeps each Claude Desktop session to its own process when the app hosts several", async () => {
    const tree = `${process.pid} 400 claude.exe\r\n${process.ppid} 400 claude.exe\r\n400 300 Claude.exe\r\n300 1 Claude.exe\r\n`;
    listProcesses.mockImplementation(() => Promise.resolve(tree));
    const calls = vi.spyOn(router, "call");
    const away = { CLAUDE_PID: String(process.ppid) };
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: join(home, "away"), session_id: "away" }, away);
    expect(JSON.stringify(await speak("claude", [call("list_agents")]))).toContain("cannot tell");
    expect(calls).not.toHaveBeenCalled();
    await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home, session_id: "release" }, { CLAUDE_PID: "700" });
    expect(JSON.stringify(await speak("claude", [call("list_agents")]))).toContain("You are claude-desktop");
    expect(calls.mock.calls.map(([session]) => session.id)).toEqual(["claude-desktop:release"]);
  });

  describe("after an app update", () => {
    const OTHER = "different version than Whipster";
    const post = async (path: string, body: object) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ pid: process.pid, cwd: home, ...body }),
      });
      return JSON.parse((await response.text()) || "null") as unknown;
    };

    beforeEach(async () => {
      const pool = { id: "p", name: "menu work", providers: ["grok", "opencode"], ask: false };
      routing = { active: "f", flows: [{ id: "f", main: "claude-desktop", pools: [pool] }] };
      await runHook("claude", { hook_event_name: "UserPromptSubmit", cwd: home });
      await runHook("grok", { hook_event_name: "UserPromptSubmit", cwd: home, session_id: "g" });
    });

    it("gives a current bridge its replies without a warning", async () => {
      const listed = JSON.stringify(await speak("claude", [call("list_agents")]));
      const sent = JSON.stringify(await speak("claude", [call("send_task", { kind: "menu work", task: "Build the menu" })]));
      expect(listed).toContain("You are claude-desktop");
      expect(listed).not.toContain(OTHER);
      expect(sent).toContain("Task 1 is waiting for grok");
      expect(sent).not.toContain(OTHER);
    });

    it.each([
      ["no hash", {}],
      ["another hash", { hash: "0".repeat(64) }],
    ])("warns a bridge with %s and still sends its task", async (_name, extra) => {
      const warned = (text: string) => ({ error: false, text: expect.stringMatching(new RegExp(`${text}[^]*\\n[^\\n]*${OTHER}[^\\n]*Start a new session to load the current one[^\\n]*$`, "u")) });
      const args = { kind: "menu work", task: "Build the menu" };
      expect(await post("/router/claude", { tool: "list_agents", args: {}, ...extra })).toEqual(warned("You are claude-desktop"));
      expect(await post("/router/claude", { tool: "send_task", args, ...extra })).toEqual(warned("Task 1 is waiting for grok"));
      expect(router.snapshot()).toMatchObject([{ id: "1", to: "grok:g", from: "claude-desktop:s" }]);
      const rating = { id: "1", outcome: "abandoned", cause: "none" };
      expect(JSON.stringify(await post("/router/claude", { tool: "rate_task", args: rating, ...extra }))).not.toContain(OTHER);
    });

    it("does not warn OpenCode or a run that Whipster started", async () => {
      await post("/hook/opencode", { hook_event_name: "UserPromptSubmit", session_id: "o" });
      const listed = JSON.stringify(await post("/router/opencode", { tool: "list_agents", args: {} }));
      expect(listed).toContain("You are opencode");
      expect(listed).not.toContain(OTHER);
      const run = JSON.stringify(await post("/router/codex", { tool: "list_agents", args: {}, run: "0".repeat(64) }));
      expect(run).toContain("no longer valid");
      expect(run).not.toContain(OTHER);
    });
  });

  it("explains an unknown session and a closed app", async () => {
    expect(JSON.stringify(await speak("claude", [call("list_agents")], { GROK_SESSION_ID: "g" }))).toContain("cannot tell");
    await removeHome(join(home, "bridge.json"));
    expect(JSON.stringify(await speak("claude", [call("list_agents")]))).toContain("not running");
  });
});

describe("integrations", () => {
  it("knows how to add the router to each tool", async () => {
    expect(routerCommand("claude", true, places)).toMatch(/^claude mcp add --scope user whipster -- node ".+whipster-mcp\.mjs" claude$/u);
    expect(routerCommand("codex", false, places)).toBe("codex mcp remove whipster");
    writeJson(join(home, ".claude.json"), { mcpServers: { whipster: {} } });
    mkdirSync(join(home, ".codex"));
    writeFileSync(join(home, ".codex", "config.toml"), 'model = "x"\n[mcp_servers.whipster]\n');
    expect(routerConnections(home)).toEqual({ claude: true, codex: true, grok: false, opencode: false });
    await expect(runCommand("node --version", home)).resolves.toMatch(/^v\d/u);
    await expect(runCommand("node --nope", home)).rejects.toThrow("bad option");
  });

  it("keeps at most the last megabyte of what a command prints", async () => {
    const print = (stream: string, end: string) =>
      writeFileSync(join(home, "print.mjs"), `process.${stream}.write("x".repeat(3 * 1024 * 1024) + "end", () => { ${end} });`);
    print("stdout", "");
    const output = await runCommand("node print.mjs", home);
    expect(output).toHaveLength(1024 * 1024);
    expect(output.endsWith("xend")).toBe(true);
    print("stderr", "process.exit(1)");
    const { message } = await runCommand("node print.mjs", home).then(() => new Error("passed"), (error: Error) => error);
    expect(message).toHaveLength(1024 * 1024);
  }, 20_000);

  it("stops listening to a command that ran out of time", async () => {
    const mark = join(home, "closed");
    writeFileSync(join(home, "child.mjs"), `
      import { writeFileSync } from "node:fs";
      process.stdout.on("error", () => { writeFileSync("closed", ""); process.exit(); });
      setInterval(() => process.stdout.write("still here"), 50);
      setTimeout(() => process.exit(), 15000);
    `);
    writeFileSync(join(home, "launcher.mjs"), `
      import { spawn } from "node:child_process";
      spawn(process.execPath, ["child.mjs"], { stdio: ["ignore", "inherit", "inherit"], detached: true, windowsHide: true }).unref();
    `);
    writeFileSync(join(home, "parent.mjs"), `
      import { spawn } from "node:child_process";
      spawn(process.execPath, ["launcher.mjs"], { stdio: ["ignore", "inherit", "inherit"] });
      setInterval(() => {}, 1000);
    `);
    await expect(runCommand("node parent.mjs", home, 4000)).rejects.toThrow("Command timed out");
    await vi.waitFor(() => expect(existsSync(mark)).toBe(true), 10_000);
  }, 20_000);

  it("ends the programs a command started when time runs out", async () => {
    const pidFile = join(home, "child.pid");
    writeFileSync(join(home, "child.mjs"), 'import { writeFileSync } from "node:fs";writeFileSync("child.pid", String(process.pid));setInterval(() => {}, 1000);');
    writeFileSync(
      join(home, "parent.mjs"),
      'import { spawn } from "node:child_process";spawn(process.execPath, ["child.mjs"], { stdio: "inherit" });setInterval(() => {}, 1000);',
    );
    await expect(runCommand("node parent.mjs", home, 4000)).rejects.toThrow("Command timed out: node parent.mjs");
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(pid).toBeGreaterThan(0);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow("ESRCH"), 10_000);
  }, 20_000);

  it("connects and disconnects every tool without losing settings", () => {
    const claude = configPath("claude", home);
    const original = { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "mine" }] }] } };
    writeJson(claude, original);
    for (const client of CLIENTS) {
      connect(client, places);
    }
    expect(Object.values(connections(home))).toEqual([true, true, true, true]);
    expect(readJson(`${claude}.whipster.bak`)).toEqual(original);
    expect(existsSync(join(home, "whipster-hook.mjs"))).toBe(true);
    for (const client of CLIENTS) {
      disconnect(client, places);
    }
    expect(Object.values(connections(home))).toEqual([false, false, false, false]);
    expect(readJson(claude)).toEqual(original);
  });

  describe("on a server without a screen", () => {
    const failing = (pattern: RegExp) =>
      vi.fn<typeof runCommand>((command) => (pattern.test(command) ? Promise.reject(new Error("not found")) : Promise.resolve("")));

    it("adds the hooks and the router of the listed tools only", async () => {
      const run = failing(/^never$/u);
      expect(await connectAll(["claude", "codex"], places, run)).toEqual([]);
      expect(connections(home)).toEqual({ claude: true, codex: true, grok: false, opencode: false });
      const added = run.mock.calls.map(([command]) => command).filter((command) => command.includes(" mcp "));
      expect(added).toEqual([routerCommand("claude", true, places), routerCommand("codex", true, places)]);
    });

    it("leaves a connected tool and the backup of its first settings alone when the service starts again", async () => {
      const path = configPath("claude", home);
      writeJson(path, { model: "opus" });
      await connectAll(["claude"], places, failing(/^never$/u));
      writeJson(join(home, ".claude.json"), { mcpServers: { whipster: {} } });
      const before = readFileSync(path, "utf8");
      expect(await connectAll(["claude"], places, failing(/ mcp /u))).toEqual([]);
      expect(readFileSync(path, "utf8")).toBe(before);
      expect(readJson(`${path}.whipster.bak`)).toEqual({ model: "opus" });
    });

    it("names the tool that failed, connects the next one and adds the missing router at the next start", async () => {
      expect(await connectAll(["claude", "codex"], places, failing(/^claude /u))).toEqual(["claude is not fully connected: Error: not found"]);
      expect(connections(home)).toMatchObject({ claude: true, codex: true });
      const again = failing(/^never$/u);
      expect(await connectAll(["claude"], places, again)).toEqual([]);
      expect(again).toHaveBeenLastCalledWith(routerCommand("claude", true, places), home);
    });

    it.each([
      ["[mcp_servers.whipster]"],
      ['[mcp_servers."whipster"]'],
      ["[ 'mcp_servers' . 'whipster' ] # mine"],
      ['["mcp_servers"."whip\\u0073ter"]'],
      ["[mcp_servers.whipster.env]\nA = '1'"],
      ['[mcp_servers]\nwhipster = { command = "node", args = ["a"] }'],
      ['[mcp_servers]\r\nwhipster.command = "node"\r\n'],
      ["mcp_servers.whipster.command = 'node'"],
      ["mcp_servers = { other = { command = 'x' }, \"whipster\" = { command = 'node' } }"],
    ])("keeps the router entry the user wrote as %j", async (entry) => {
      const path = join(home, ".codex", "config.toml");
      mkdirSync(join(home, ".codex"));
      writeFileSync(path, entry);
      expect(await connectAll(["codex"], places, failing(/ mcp /u))).toEqual([]);
      expect(routerConnections(home).codex).toBe(true);
      expect(readFileSync(path, "utf8")).toBe(entry);
    });

    it.each([
      ["a comment", "# [mcp_servers.whipster]\n"],
      ["a long text", 'notes = """\n[mcp_servers.whipster]\n"""\nplain = \'\'\'\n[mcp_servers.whipster]\n\'\'\'\n'],
      ["one quoted key with a dot", '["mcp_servers.whipster"]\n'],
      ["another table", "[other.mcp_servers.whipster]\n[mcp_servers.whipster-old]\n"],
      ["a list of tables", "servers = [\n  { mcp_servers.whipster = 1 }, # old\n]\n[[mcp]]\nat = 2026-12-23 10:00:00Z\nratio = -1.5e3\non = true\n"],
    ])("adds the router when the name stands only in %s", async (_name, content) => {
      mkdirSync(join(home, ".codex"));
      writeFileSync(join(home, ".codex", "config.toml"), content);
      const run = failing(/^never$/u);
      expect(await connectAll(["codex"], places, run)).toEqual([]);
      expect(run).toHaveBeenLastCalledWith(routerCommand("codex", true, places), home);
    });

    it.each([
      ["codex", ".codex/config.toml", 'model = "x"\n[mcp_servers."whipster"\ncommand = "node"\n', "line 2 is not valid TOML"],
      ["codex", ".codex/config.toml", 'model = """x\n[mcp_servers]\n', "line 1 is not valid TOML"],
      ["codex", ".codex/config.toml", "model = x\n", "line 1 is not valid TOML"],
      ["grok", ".grok/config.toml", "args = [1, 2\n[mcp_servers]\n", "line 2 is not valid TOML"],
      ["claude", ".claude.json", '{ "mcpServers": ', "JSON"],
    ] as const)("does not add the router to %s when %s is not clear: %j", async (client, file, content, reason) => {
      const path = join(home, file);
      mkdirSync(join(home, `.${client}`), { recursive: true });
      writeFileSync(path, content);
      const run = failing(/^never$/u);
      const problems = await connectAll([client], places, run);
      expect(problems).toEqual([expect.stringContaining(`${client} is not fully connected`)]);
      expect(problems[0]).toContain(`${path} cannot be read, so the router was not added`);
      expect(problems[0]).toContain(reason);
      expect(run.mock.calls.map(([command]) => command)).toEqual(["node --version"]);
      expect(readFileSync(path, "utf8")).toBe(content);
    });

    it("changes no settings when Node.js is missing", async () => {
      expect(await connectAll(["claude", "opencode"], places, failing(/^node /u))).toEqual([NO_NODE]);
      expect(connections(home)).toEqual({ claude: false, codex: false, grok: false, opencode: false });
    });
  });

  it("brings the OpenCode plugin up to date on start, only when it is connected", () => {
    const path = configPath("opencode", home);
    expect(upgradeHooks(places)).toEqual([]);
    expect(existsSync(path)).toBe(false);
    connect("opencode", places);
    const current = readFileSync(path, "utf8");
    expect(upgradeHooks(places)).toEqual([]);
    writeFileSync(path, "old");
    expect(upgradeHooks(places)).toEqual(["opencode"]);
    expect(readFileSync(path, "utf8")).toBe(current);
  });

  it("brings hooks of connected tools up to date on start", async () => {
    connect("claude", places);
    const path = configPath("claude", home);
    const current = readJson(path);
    expect(upgradeHooks(places)).toEqual([]);
    writeJson(path, JSON.parse(JSON.stringify(current).replace("Workflow|", "")));
    expect(upgradeHooks(places)).toEqual(["claude"]);
    expect(readJson(path)).toEqual(current);
    writeJson(path, JSON.parse(JSON.stringify(current).replace("Workflow|", "")));
    await removeHome(`${path}.whipster.bak`);
    mkdirSync(`${path}.whipster.bak`);
    expect(upgradeHooks(places)).toEqual([]);
  });

  it.each(["claude", "codex"] as const)("disconnects %s without touching a foreign hook with a similar name or an event that is not a list", (client) => {
    const path = configPath(client, home);
    const original = { hooks: { Stop: [{ hooks: [{ type: "command", command: 'node "C:/tools/my-whipster-hook.mjs"' }] }], Custom: { mine: true } } };
    writeJson(path, original);
    expect(connections(home)[client]).toBe(false);
    connect(client, places);
    expect(connections(home)[client]).toBe(true);
    disconnect(client, places);
    expect(connections(home)[client]).toBe(false);
    expect(readJson(path)).toEqual(original);
  });

  it("refuses to connect when an event it needs is not a list, and leaves the config as it was", () => {
    const path = configPath("claude", home);
    writeJson(path, { hooks: { Stop: { mine: true } } });
    const before = readFileSync(path, "utf8");
    expect(() => connect("claude", places)).toThrow("hooks.Stop is not a list");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(existsSync(`${path}.whipster.bak`)).toBe(false);
  });

  it("reports a connected tool whose hooks cannot be upgraded", async () => {
    connect("claude", places);
    const path = configPath("claude", home);
    const config = readJson(path);
    writeJson(path, { ...config, hooks: { ...asObject(config.hooks), Stop: null } });
    const before = readFileSync(path, "utf8");
    expect(upgradeHooks(places)).toEqual([]);
    const problems = await connectAll(["claude"], places, () => Promise.resolve(""));
    expect(problems).toEqual([expect.stringContaining("hooks.Stop is not a list")]);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("refuses to touch a config it cannot read", () => {
    const path = configPath("codex", home);
    mkdirSync(join(home, ".codex"));
    writeFileSync(path, "{ // comment\n}");
    expect(() => connect("codex", places)).toThrow("JSON");
    expect(readFileSync(path, "utf8")).toBe("{ // comment\n}");
    expect(connections(home).codex).toBe(false);
    writeFileSync(path, "[]");
    expect(() => readJson(path)).toThrow("not a JSON object");
    writeFileSync(path, "﻿{}");
    expect(readJson(path)).toEqual({});
    writeFileSync(path, " ");
    expect(readJson(path)).toEqual({});
  });
});

describe("OpenCode plugin", () => {
  it("answers permissions and continues an idle session", async () => {
    vi.stubEnv("WHIPSTER_HOME", home);
    const replies = [{ type: "allow" }, { type: "continue", reason: "Whipster: go" }];
    const fetcher = vi.fn<(url: string, options: { body: string }) => Promise<{ ok: boolean; text: () => Promise<string> }>>(() =>
      Promise.resolve({ ok: true, text: () => Promise.resolve(JSON.stringify(replies.shift() ?? null)) }),
    );
    vi.stubGlobal("fetch", fetcher);
    const path = "../bridge/whipster-opencode.js";
    const { Whipster } = await import(path);
    const respond = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const promptAsync = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const client = { postSessionIdPermissionsPermissionId: respond, session: { promptAsync } };
    const hooks = await Whipster({ client, directory: "/work" });
    const asked = { id: "p", sessionID: "s", permission: "bash", patterns: ["npm test"], metadata: {} };
    await hooks.event({ event: { type: "permission.asked", properties: asked } });
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    expect(respond).toHaveBeenCalledWith({ path: { id: "s", permissionID: "p" }, body: { response: "once" } });
    await hooks.event({ event: { type: "session.idle", properties: { sessionID: "s" } } });
    await vi.waitFor(() => expect(promptAsync).toHaveBeenCalled());
    await hooks.event({ event: { type: "unrelated", properties: {} } });
    await hooks["chat.message"]({ sessionID: "s" }, { parts: [{ type: "text", text: "Whipster: go" }] });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    expect(JSON.parse(fetcher.mock.calls[2]?.[1].body ?? "")).toMatchObject({ from_whipster: true });
  });
});

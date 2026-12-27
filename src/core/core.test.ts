import { describe, expect, it } from "vitest";
import { addHooks, hasHooks, removeHooks } from "./connect.ts";
import { normalize, sourceOf } from "./normalize.ts";
import { DEFAULT_RULES } from "./policy.ts";
import { formatReply } from "./replies.ts";
import { parseSettings } from "./settings.ts";
import { applyTasks } from "./tasks.ts";

describe("normalize", () => {
  it("names the source from the client and entrypoint", () => {
    expect(sourceOf("claude", "claude-desktop")).toBe("claude-desktop");
    expect(sourceOf("claude", "cli")).toBe("claude-cli");
    expect(sourceOf("claude", "")).toBe("claude-other");
    expect(sourceOf("codex", "claude-desktop")).toBe("codex");
  });

  it("rejects events it cannot place", () => {
    expect(normalize("codex", "", null)).toBeNull();
    expect(normalize("codex", "", { hook_event_name: "Stop" })).toBeNull();
    expect(normalize("codex", "", { hook_event_name: "Other", session_id: "1" })).toBeNull();
    expect(normalize("claude", "", { hook_event_name: "PreToolUse", session_id: "1", tool_name: "TaskCreate" })).toBeNull();
  });
});

describe("applyTasks", () => {
  const statuses = (tasks: readonly { status: string }[]) => tasks.map(({ status }) => status);

  it("follows plan tools", () => {
    const codex = applyTasks([], "update_plan", { plan: [{ step: "a", status: "pending" }] }, null);
    expect(codex).toEqual([{ id: "1", text: "a", status: "open" }]);
    const name = "mcp__ccd_turn__update_plan";
    const items = [{ status: "in_progress" }, { status: "pending" }, { status: "pending" }];
    const start = applyTasks([], name, { items }, null);
    const next = applyTasks(start, name, { advance: true }, null);
    expect(statuses(next)).toEqual(["done", "active", "open"]);
    expect(statuses(applyTasks(next, name, { done: [2], start: 3 }, null))).toEqual(["done", "done", "active"]);
    expect(statuses(applyTasks(next, name, { done: [2, 3] }, null))).toEqual(["done", "done", "done"]);
    const last = applyTasks(applyTasks(next, name, { advance: true }, null), name, { advance: true }, null);
    expect(statuses(last)).toEqual(["done", "done", "done"]);
  });

  it("follows single task tools", () => {
    const first = applyTasks([], "TaskCreate", { subject: "a" }, { task: { id: "7" } });
    const second = applyTasks(first, "TaskCreate", { subject: "b" }, null);
    expect(second.map(({ id }) => id)).toEqual(["7", "2"]);
    expect(statuses(applyTasks(second, "TaskUpdate", { taskId: "7", status: "completed" }, null))).toEqual([
      "done",
      "open",
    ]);
    expect(applyTasks(second, "TaskUpdate", { taskId: "7" }, null)).toBe(second);
  });
});

describe("parseSettings", () => {
  it("starts with Claude Desktop only", () => {
    const { sources, rules, maxWhips, whipMode } = parseSettings(null);
    expect(Object.entries(sources).filter(([, { approve, whip }]) => approve || whip)).toEqual([
      ["claude-desktop", { approve: true, whip: true }],
    ]);
    expect(rules).toEqual(DEFAULT_RULES);
    expect([maxWhips, whipMode]).toEqual([3, "auto"]);
    expect(parseSettings(null).askCommands).toBe(true);
  });

  it("cleans stored values", () => {
    const parsed = parseSettings({
      sources: { codex: { approve: true, whip: "yes" } },
      folders: [" C:/work ", "", 4],
      rules: ["*", "npm test"],
      maxWhips: 99,
      walking: false,
    });
    expect(parsed.sources.codex).toEqual({ approve: true, whip: false });
    expect(parsed.folders).toEqual(["C:/work"]);
    expect(parsed.rules).toEqual(["npm test"]);
    expect([parsed.maxWhips, parsed.walking]).toEqual([3, false]);
    expect(parseSettings({ maxWhips: 5 }).maxWhips).toBe(5);
    expect([parseSettings({}).desktop, parseSettings({ desktop: true }).desktop]).toEqual([false, true]);
  });
});

describe("formatReply", () => {
  it("speaks each tool's format", () => {
    expect(formatReply("claude", { type: "none" })).toBeNull();
    expect(formatReply("codex", { type: "continue", reason: "go" })).toEqual({ decision: "block", reason: "go" });
    expect(formatReply("claude", { type: "block", reason: "route it" })).toEqual({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "route it" },
    });
    expect(formatReply("opencode", { type: "allow" })).toEqual({ type: "allow" });
    expect(formatReply("claude", { type: "allow" })).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    });
    expect(formatReply("claude", { type: "deny", message: "no" })).toMatchObject({
      hookSpecificOutput: { decision: { behavior: "deny", message: "no" } },
    });
  });
});

describe("hook configuration", () => {
  const foreign = { type: "command", command: "node guard.mjs" };
  const config = { model: "x", hooks: { Stop: [{ hooks: [foreign] }], Custom: [] } };

  it("adds hooks beside existing ones and removes only its own", () => {
    const added = addHooks(config, "claude", "C:\\app\\whipster-hook.mjs");
    expect(hasHooks(config)).toBe(false);
    expect(hasHooks(added)).toBe(true);
    expect(JSON.stringify(added)).toContain('node \\"C:/app/whipster-hook.mjs\\" claude');
    expect(addHooks(added, "claude", "C:\\app\\whipster-hook.mjs")).toEqual(added);
    expect(removeHooks(added)).toEqual(config);
  });

  it("keeps a foreign hook that shares a group", () => {
    const mixed = { hooks: { Stop: [{ hooks: [foreign, { command: "node whipster-hook.mjs" }] }] } };
    expect(removeHooks(mixed)).toEqual({ hooks: { Stop: [{ hooks: [foreign] }] } });
    expect(removeHooks({ a: 1 })).toEqual({ a: 1 });
  });

  it.each([
    'node "C:/Users/Jan Nowak/AppData/Roaming/whipster/whipster-hook.mjs" claude',
    'node "/home/o\'neil/.config/whipster/whipster-hook.mjs" codex',
    'node "C:\\Program Files\\whipster\\whipster-hook.mjs" grok',
    "node 'C:\\my apps\\whipster-hook.mjs' claude",
    "node C:/Program Files/whipster/whipster-hook.mjs claude",
    "node /opt/whipster/whipster-hook.mjs",
    'node "$HOME"/whipster/whipster-hook.mjs claude',
    "node whipster-hook.mjs",
    "whipster-hook.mjs",
  ])("recognises and removes its own hook in %s", (command) => {
    const own = { hooks: { Stop: [{ hooks: [foreign, { type: "command", command }] }] } };
    expect(hasHooks(own)).toBe(true);
    expect(removeHooks(own)).toEqual({ hooks: { Stop: [{ hooks: [foreign] }] } });
  });

  it.each([
    "node my-whipster-hook.mjs",
    'node "C:/tools/my-whipster-hook.mjs" claude',
    'node "C:\\tools\\my whipster-hook.mjs"',
    "node '/tools/my whipster-hook.mjs'",
    "node /tools/whipster-hook.mjs.old",
    'node C:/tools/"whipster-hook.mjs".old',
    'node "/tools/whipster-hook.mjs/run.mjs"',
    "node /tools/whipster-hookXmjs",
  ])("leaves the foreign hook %s alone", (command) => {
    const other = { hooks: { Stop: [{ hooks: [{ type: "command", command }] }] } };
    expect(hasHooks(other)).toBe(false);
    expect(removeHooks(other)).toEqual(other);
    expect(removeHooks(addHooks(other, "claude", "C:\\app\\whipster-hook.mjs"))).toEqual(other);
  });

  it.each([{ hooks: [foreign] }, "mine", null, 0])("keeps an event whose value is %j and refuses to add its own hook there", (value) => {
    const odd = { hooks: { Stop: value, Custom: value } };
    expect(removeHooks(odd)).toEqual(odd);
    expect(() => addHooks(odd, "claude", "x/whipster-hook.mjs")).toThrow("hooks.Stop is not a list");
    const unused = { hooks: { Custom: value } };
    const added = addHooks(unused, "claude", "x/whipster-hook.mjs");
    expect(added).toMatchObject(unused);
    expect(removeHooks(added)).toEqual(unused);
  });

  it("asks each tool only for events it has", () => {
    const events = (client: "codex" | "grok") => Object.keys(addHooks({}, client, "x/whipster-hook.mjs").hooks as object);
    expect(events("codex")).toContain("PreToolUse");
    expect(events("grok")).toContain("PreToolUse");
    expect(events("codex")).not.toContain("Notification");
    expect(events("grok")).not.toContain("PermissionRequest");
  });
});

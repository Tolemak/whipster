import { asArray, asObject, asString } from "./json.ts";
import type { AgentEvent, Client, EventKind, Source } from "./types.ts";

const KINDS: Readonly<Record<string, EventKind>> = {
  SessionStart: "start",
  UserPromptSubmit: "prompt",
  PermissionRequest: "permission",
  PreToolUse: "spawn",
  PostToolUse: "tasks",
  Notification: "notification",
  Stop: "stop",
  StopFailure: "limit",
  SessionEnd: "end",
};

const SPAWN_TOOLS: ReadonlySet<string> = new Set(["Agent", "Task", "Workflow", "spawn_agent", "spawn_subagent"]);

export function sourceOf(client: Client, entrypoint: string): Source {
  if (client !== "claude") {
    return client;
  }
  if (entrypoint === "claude-desktop") {
    return "claude-desktop";
  }
  return entrypoint === "cli" ? "claude-cli" : "claude-other";
}

export function normalize(client: Client, entrypoint: string, payload: unknown): AgentEvent | null {
  const raw = asObject(payload);
  const kind = KINDS[asString(raw.hook_event_name)];
  const sessionId = asString(raw.session_id);
  const otherFailure = kind === "limit" && raw.error !== "rate_limit";
  const otherTool = kind === "spawn" && !SPAWN_TOOLS.has(asString(raw.tool_name));
  if (kind === undefined || sessionId === "" || otherFailure || otherTool) {
    return null;
  }
  const running = asArray(raw.background_tasks).length + asArray(raw.session_crons).length;
  return {
    source: sourceOf(client, entrypoint),
    sessionId,
    cwd: asString(raw.cwd),
    kind,
    toolName: asString(raw.tool_name),
    toolInput: asObject(raw.tool_input),
    toolResponse: raw.tool_response,
    fromWhipster: raw.from_whipster === true,
    fromSubagent: asString(raw.agent_id) !== "",
    lastMessage: asString(raw.last_assistant_message),
    backgroundTasks: running,
    permissionMode: asString(raw.permission_mode),
    transcript: asString(raw.transcript_path),
    pid: Number(raw.pid ?? 0),
  };
}

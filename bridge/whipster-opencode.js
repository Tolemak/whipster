import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

async function send(payload) {
  if (process.env.WHIPSTER_RUN) {
    return null;
  }
  try {
    const home = process.env.WHIPSTER_HOME ?? join(homedir(), ".whipster");
    const { port, token } = JSON.parse(readFileSync(join(home, "bridge.json"), "utf8"));
    const response = await fetch(`http://127.0.0.1:${port}/hook/opencode`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = response.ok ? await response.text() : "";
    return body === "" ? null : JSON.parse(body);
  } catch {
    return null;
  }
}

export const Whipster = async ({ client, directory }) => {
  const report = (name, sessionId, extra = {}) =>
    send({ hook_event_name: name, session_id: sessionId, cwd: directory, pid: process.pid, ...extra });

  const permission = async (info) => {
    const shell = (info.permission ?? info.type) === "bash";
    const command = info.metadata?.command ?? [info.patterns ?? info.pattern ?? []].flat().join(" ");
    const reply = await report("PermissionRequest", info.sessionID, {
      tool_name: shell ? "Bash" : String(info.permission ?? info.type ?? "tool"),
      tool_input: shell ? { command } : { request: info.title ?? info.patterns ?? info.pattern ?? "" },
    });
    if (reply?.type === "allow" || reply?.type === "deny") {
      await client.postSessionIdPermissionsPermissionId({
        path: { id: info.sessionID, permissionID: info.id },
        body: { response: reply.type === "allow" ? "once" : "reject" },
      });
    }
  };

  const idle = async (sessionID) => {
    const reply = await report("Stop", sessionID);
    if (reply?.type === "continue") {
      await client.session.promptAsync({
        path: { id: sessionID },
        body: { parts: [{ type: "text", text: reply.reason }] },
      });
    }
  };

  const handlers = {
    "session.created": (info) => report("SessionStart", info.info?.id),
    "session.deleted": (info) => report("SessionEnd", info.info?.id),
    "session.idle": (info) => idle(info.sessionID),
    "todo.updated": (info) =>
      report("PostToolUse", info.sessionID, { tool_name: "TodoWrite", tool_input: { todos: info.todos } }),
    "permission.asked": permission,
    "permission.updated": permission,
  };

  return {
    config: async (config) => {
      const script = join(process.env.WHIPSTER_HOME ?? join(homedir(), ".whipster"), "whipster-mcp.mjs");
      config.mcp = { ...config.mcp, whipster: { type: "local", command: ["node", script, "opencode"], enabled: true } };
    },
    event: async ({ event }) => {
      void Promise.resolve(handlers[event.type]?.(event.properties)).catch(() => {});
    },
    "chat.message": async ({ sessionID }, { parts }) => {
      const own = parts.some((part) => part.type === "text" && part.text.startsWith("Whipster:"));
      void report("UserPromptSubmit", sessionID, { from_whipster: own });
    },
  };
};

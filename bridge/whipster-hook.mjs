import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

const FIELDS = [
  "hook_event_name",
  "session_id",
  "cwd",
  "tool_name",
  "tool_input",
  "tool_response",
  "agent_id",
  "permission_mode",
  "last_assistant_message",
  "background_tasks",
  "session_crons",
  "transcript_path",
  "error",
];

const camel = (key) => key.replace(/_([a-z])/gu, (_match, letter) => letter.toUpperCase());

function slimOf(payload) {
  const entries = FIELDS.map((key) => [key, payload[key] ?? payload[camel(key)]]);
  const slim = Object.fromEntries(entries.filter(([, value]) => value !== undefined));
  return payload.subagentType ? { agent_id: payload.subagentType, ...slim } : slim;
}

function post(target, client, body, event) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: target.port,
        path: `/hook/${client}`,
        method: "POST",
        headers: {
          authorization: `Bearer ${target.token}`,
          "content-type": "application/json",
          "x-entrypoint": process.env.CLAUDE_CODE_ENTRYPOINT ?? "",
        },
      },
      (res) => {
        text(res).then((value) => res.statusCode === 200 ? resolve(value) : reject(new Error("Hook rejected")), reject);
      },
    );
    req.on("error", reject);
    if (event !== "PermissionRequest") {
      const timeout = event === "SessionEnd" ? 600 : event === "PreToolUse" ? 9500 : 4500;
      const timer = setTimeout(() => req.destroy(new Error("Hook timeout")), timeout);
      req.once("close", () => clearTimeout(timer));
    }
    req.end(body);
  });
}

async function main() {
  const client = process.argv[2] ?? "";
  if (process.env.WHIPSTER_RUN || (client === "claude" && process.env.GROK_SESSION_ID)) {
    return;
  }
  const payload = JSON.parse(await text(process.stdin));
  const home = process.env.WHIPSTER_HOME ?? join(homedir(), ".whipster");
  const slim = slimOf(payload);
  slim.from_whipster = String(payload.prompt ?? "").startsWith("Whipster:");
  slim.pid = Number((client === "claude" && process.env.CLAUDE_PID) || process.ppid);
  let reply;
  try {
    const target = JSON.parse(readFileSync(join(home, "bridge.json"), "utf8"));
    reply = await post(target, client, JSON.stringify(slim), slim.hook_event_name);
  } catch {
    try {
      writeFileSync(join(home, "sessions.missed"), String(slim.pid), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST") {
        writeFileSync(join(home, "sessions.json"), "", { mode: 0o600 });
      }
    }
    return;
  }
  if (reply !== "") {
    process.stdout.write(reply);
  }
}

main().catch(() => {
  process.exitCode = 0;
});

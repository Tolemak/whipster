import type { Client, Reply } from "./types.ts";

export function formatReply(client: Client, reply: Reply): object | null {
  if (reply.type === "none") {
    return null;
  }
  if (client === "opencode") {
    return reply;
  }
  if (reply.type === "continue") {
    return { decision: "block", reason: reply.reason };
  }
  if (reply.type === "block") {
    return {
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reply.reason },
    };
  }
  const decision = reply.type === "allow" ? { behavior: "allow" } : { behavior: "deny", message: reply.message };
  return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision } };
}

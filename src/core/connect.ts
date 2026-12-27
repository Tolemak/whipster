import { asArray, asObject, asString, isObject, type JsonObject } from "./json.ts";
import type { Client } from "./types.ts";

export const HOOK_FILE = "whipster-hook.mjs";
export type HookClient = Exclude<Client, "opencode">;

const TASK_TOOLS = "TodoWrite|TaskCreate|TaskUpdate|update_plan|mcp__ccd_turn__update_plan";
const COMMAND_WORDS = /(?:"[^"]*"|'[^']*'|[^\s"'])+/gu;
const APPROVAL_TIMEOUT = 70;
const COMMON = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "SessionEnd"] as const;
const EVENTS: Readonly<Record<HookClient, readonly string[]>> = {
  claude: [...COMMON, "PermissionRequest", "Notification", "StopFailure"],
  codex: [...COMMON, "PermissionRequest"],
  grok: [...COMMON, "Notification"],
};
const MATCHERS: Readonly<Record<string, string>> = {
  PreToolUse: "Agent|Task|Workflow|spawn_agent|spawn_subagent",
  PostToolUse: TASK_TOOLS,
  Notification: "permission_prompt",
  StopFailure: "rate_limit",
};

function timeoutOf(event: string): number {
  if (event === "PreToolUse") {
    return 10;
  }
  if (event === "PermissionRequest") {
    return APPROVAL_TIMEOUT;
  }
  return event === "SessionEnd" ? 1 : 5;
}

function isOurs(hook: unknown): boolean {
  const words = asString(asObject(hook).command).match(COMMAND_WORDS) ?? [];
  return words.some((word) => word.replace(/"([^"]*)"|'([^']*)'/gu, "$1$2").split(/[\\/]/u).at(-1) === HOOK_FILE);
}

function withoutOurs(groups: readonly unknown[]): readonly unknown[] {
  return groups.flatMap((group) => {
    if (!isObject(group) || !Array.isArray(group.hooks) || !group.hooks.some(isOurs)) {
      return [group];
    }
    const hooks = group.hooks.filter((hook) => !isOurs(hook));
    return hooks.length === 0 ? [] : [{ ...group, hooks }];
  });
}

export function removeHooks(config: JsonObject): JsonObject {
  if (!isObject(config.hooks)) {
    return config;
  }
  const hooks = Object.entries(config.hooks).flatMap(([event, groups]) => {
    if (!Array.isArray(groups)) {
      return [[event, groups] as const];
    }
    const kept = withoutOurs(groups);
    return kept.length === 0 && groups.length > 0 ? [] : [[event, kept] as const];
  });
  return { ...config, hooks: Object.fromEntries(hooks) };
}

export function addHooks(config: JsonObject, client: HookClient, scriptPath: string): JsonObject {
  const clean = removeHooks(config);
  const command = `node "${scriptPath.replaceAll("\\", "/")}" ${client}`;
  const hooks: JsonObject = { ...asObject(clean.hooks) };
  for (const event of EVENTS[client]) {
    const present = event in hooks ? hooks[event] : [];
    if (!Array.isArray(present)) {
      throw new Error(`hooks.${event} is not a list, so Whipster's hooks were not added. Correct it in the config file and connect again.`);
    }
    const matcher = MATCHERS[event];
    const group = { hooks: [{ type: "command", command, timeout: timeoutOf(event) }] };
    hooks[event] = [...present, matcher === undefined ? group : { matcher, ...group }];
  }
  return { ...clean, hooks };
}

export function hasHooks(config: JsonObject): boolean {
  return Object.values(asObject(config.hooks)).some((groups) =>
    asArray(groups).some((group) => asArray(asObject(group).hooks).some(isOurs)),
  );
}

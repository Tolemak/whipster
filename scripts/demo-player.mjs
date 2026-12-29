import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { setUsed } from "./demo-home.mjs";
import { SESSIONS, TASKS } from "./demo-scenario.mjs";

const HOST = fileURLToPath(new URL("demo-session.mjs", import.meta.url));
const HOOK = fileURLToPath(new URL("../bridge/whipster-hook.mjs", import.meta.url));
const MCP = fileURLToPath(new URL("../bridge/whipster-mcp.mjs", import.meta.url));
const pause = (ms) => sleep(ms);

export const PLACES = {
  allow: ".approval .allow:not(:disabled)",
  approval: ".approval",
  report: "section.waiting details.report > summary",
  accept: "section.waiting .decide > button:first-child:not(:disabled)",
  refresh: ".limits header button:not(:disabled)",
  tab: (tab) => `#tab-${tab}`,
};

/** A made-up agent session: its own process, because Whipster tells sessions apart by process. */
export function openSession(name, { env, projects }) {
  const { client, entrypoint, project } = SESSIONS[name];
  const cwd = join(projects, project);
  const host = spawn("node", [HOST], { cwd, env: { ...env, CLAUDE_CODE_ENTRYPOINT: entrypoint }, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const waiting = new Map();
  const { promise: closed, resolve: finish } = Promise.withResolvers();
  let sequence = 0;
  const end = () => {
    waiting.forEach(({ reject }) => reject(new Error(`The ${name} session of the demo ended.`)));
    waiting.clear();
    finish();
  };
  host.on("error", end);
  host.on("close", end);
  host.stdin.on("error", () => {});
  createInterface({ input: host.stdout }).on("line", (line) => {
    const { id, output } = JSON.parse(line);
    waiting.get(id)?.resolve(output);
    waiting.delete(id);
  });
  const run = (script, input) => {
    sequence += 1;
    const answer = Promise.withResolvers();
    waiting.set(sequence, answer);
    host.stdin.write(`${JSON.stringify({ id: sequence, script, args: [client], input: `${JSON.stringify(input)}\n` })}\n`);
    return answer.promise;
  };
  return {
    hook: (event, payload = {}) => run(HOOK, { session_id: `demo-${name}`, cwd, hook_event_name: event, ...payload }),
    call: async (tool, args) => {
      const { result } = JSON.parse(await run(MCP, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }));
      const [{ text }] = result.content;
      if (result.isError) {
        throw new Error(text);
      }
      return text;
    },
    close: () => {
      host.kill();
      return closed;
    },
  };
}

export function openSessions(demo) {
  return Object.fromEntries(Object.keys(SESSIONS).map((name) => [name, openSession(name, demo)]));
}

export async function closeSessions(sessions) {
  await Promise.all(Object.values(sessions).map((session) => session.close()));
}

/** What each step of the scenario does. The panel gives `appears` and `click`, both waiting for a selector. */
export function actionsOf({ demo, sessions, panel }) {
  let asked = Promise.resolve("");
  return {
    prompt: ({ session, text }) => sessions[session].hook("UserPromptSubmit", { prompt: text }),
    plan: ({ session, todos }) => sessions[session].hook("PostToolUse", { tool_name: "TodoWrite", tool_input: { todos } }),
    ask: async ({ session, command }) => {
      asked = sessions[session].hook("PermissionRequest", { tool_name: "Bash", tool_input: { command } });
      asked.catch(() => {});
      await panel.appears(PLACES.approval);
    },
    allow: async () => {
      await panel.click(PLACES.allow);
      const answer = await asked;
      if (!answer.includes('"allow"')) {
        throw new Error(`The request was not allowed: ${answer || "no answer"}`);
      }
    },
    send: ({ task }) => {
      const { from, kind, title, text, check } = TASKS[task];
      return sessions[from].call("send_task", { kind, title, task: text, check });
    },
    report: () => panel.click(PLACES.report),
    accept: () => panel.click(PLACES.accept),
    show: ({ tab }) => panel.click(PLACES.tab(tab)),
    limit: ({ session, used }) => {
      setUsed(demo, { [SESSIONS[session].client]: used }, demo.pace);
      return panel.click(PLACES.refresh);
    },
  };
}

/** Does every step at its time and returns when the whole length has passed. */
export async function play({ steps, lengthMs, actions, pace = 1, now = Date.now, wait = pause }) {
  const start = now();
  const until = (at) => wait(Math.max(0, start + at * pace - now()));
  await Array.fromAsync(steps, async (step) => {
    await until(step.at);
    await actions[step.action](step);
  });
  await until(lengthMs);
}

/** Gives every frame its time in the recording. A late frame repeats the last picture, so the length stays right. */
export async function recordFrames({ total, frameMs, capture, write, now = Date.now, wait = pause }) {
  const start = now();
  let picture;
  await Array.fromAsync({ length: total }, async (_, index) => {
    const due = start + index * frameMs;
    if (picture === undefined || now() < due + frameMs) {
      await wait(Math.max(0, due - now()));
      picture = await capture();
    }
    write(index, picture);
  });
}

export const frameName = (index) => `frame-${String(index + 1).padStart(5, "0")}.png`;

/** Compares the end of the demo with the scenario, so a recording that went wrong is not kept as a good one. */
export function problemsIn(tasks) {
  return Object.values(TASKS).flatMap(({ title, to }) => {
    const task = tasks.find((item) => item.title === title);
    if (task === undefined) {
      return [`"${title}" was not sent`];
    }
    const isRight = task.toSource === to && task.failure === null && task.decision === "accept";
    return isRight ? [] : [`"${title}" ended at ${task.toSource} with ${task.failure ?? task.decision ?? task.state}, not accepted from ${to}`];
  });
}

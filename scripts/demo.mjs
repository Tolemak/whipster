import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const hook = fileURLToPath(new URL("../bridge/whipster-hook.mjs", import.meta.url));

function send(client, payload) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, CLAUDE_CODE_ENTRYPOINT: "claude-desktop", GROK_SESSION_ID: "" };
    const child = spawn("node", [hook, client], { env, stdio: ["pipe", "pipe", "inherit"] });
    let output = "";
    child.stdout.on("data", (data) => {
      output += data;
    });
    child.on("error", reject);
    child.on("close", () => resolve(output));
    child.stdin.end(JSON.stringify(payload));
  });
}

const shop = { session_id: "demo-shop", cwd: "C:/demo/coffee-shop" };
const api = { session_id: "demo-api", cwd: "C:/demo/roastery-api" };
const todos = [
  { content: "Add the checkout page", status: "completed" },
  { content: "Write checkout tests", status: "pending" },
  { content: "Update the menu", status: "pending" },
];

function bash(command) {
  return { ...shop, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command } };
}

export const steps = {
  prompt: () => send("claude", { ...shop, hook_event_name: "UserPromptSubmit", prompt: "Build the checkout" }),
  codex: () => send("codex", { ...api, hook_event_name: "UserPromptSubmit" }),
  tasks: () =>
    send("claude", { ...shop, hook_event_name: "PostToolUse", tool_name: "TodoWrite", tool_input: { todos } }),
  safe: () => send("claude", bash("npm test")),
  ask: () => send("claude", bash("npm install express")),
  stop: () => send("claude", { ...shop, hook_event_name: "Stop", last_assistant_message: "The page is ready." }),
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await Array.fromAsync(Object.entries(steps), async ([name, step]) => {
    process.stdout.write(`${name}: ${(await step()) || "-"}\n`);
  });
}

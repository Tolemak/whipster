import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

const PROTOCOL = "2025-06-18";
const HASH = createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).digest("hex");
const asked = process.argv[2] ?? "";
const client = asked === "claude" && process.env.GROK_SESSION_ID ? "grok" : asked;

const INSTRUCTIONS = [
  "Whipster passes work to the other AI agents that the user connected.",
  "When a request has a part that another agent can do alone, such as code, tests, a review or research, call list_agents before you start and pass the parts that fit a pool with send_task.",
  "Check the reports yourself before you rely on them. When a report says that you decide about a change, read the change with read_change and call decide_change with its seal.",
  "If the router is off or nobody can take the work, do it yourself and say so in one line. When no pool can do it, for example because it needs data, tools or access that only you have, a subagent may still start if its prompt has a line \"whipster:local: <why>\"; the user sees the reason.",
  "The user's own rules come first.",
].join(" ");

const CLOSED = "Whipster was closed before it answered. This is not a refusal by the user. Try again when Whipster runs.";

const tool = (name, description, properties = {}, required = []) => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
});

const TOOLS = [
  tool("list_agents", "Shows the pools of work the user set up in Whipster and the AI agents that take tasks from each. Call it before send_task."),
  tool(
    "send_task",
    "Passes a self-contained task to another AI agent: one with an open session in this folder, or one started in the background. The user may have to approve it. Whipster picks the first suitable agent in the user's order unless you name one.",
    {
      kind: { type: "string", description: "The name of the pool from list_agents that fits the work. Leave it out, or give one no pool has, to use the default route any, which takes any work." },
      title: { type: "string", maxLength: 80, description: "Always give it: what the task is about, in one line of at most 80 characters. The user sees it in the list of tasks." },
      task: { type: "string", maxLength: 6000, description: "Goal, files and what done looks like, in at most 6000 characters." },
      role: { type: "string", description: "Optional role from list_agents. Whipster puts its instructions before the task." },
      check: {
        type: "string",
        maxLength: 200,
        description: "Command that proves the change works, such as npm test, in at most 200 characters. Required when a background agent should change files; without it that agent only reads and reports. It runs in a fresh worktree made from the last commit, so install dependencies first, for example npm ci && npm test, or in prepare, or link them with share. Where an agent decides and the pool does not ask, any program or script inside the project passes without asking, with relative paths, cd <folder> && and installs from the project's own files or of known test tools, but not sudo, publishing, global installs, other packages by name, secret files, paths outside the project, shell syntax other than &&, double quotes and * or ? patterns, network tools, recursive rm, git commands that write or inline code.",
      },
      prepare: {
        type: "string",
        maxLength: 200,
        description: "Only with check: one command in at most 200 characters that gets the fresh worktree ready before the agent starts, such as npm ci, so that the agent can run the tests itself. It runs once per worktree, under the same rules and approval as check, and before the folders from share are linked. When it fails, takes too long, leaves changes that Git does not ignore or makes something at the path of a shared folder, no agent starts and the report says why.",
      },
      output: {
        type: "string",
        maxLength: 200,
        description: "Instead of check: a folder inside the project that Git ignores, such as var/research. The background agent then works in the real project folder, may run commands and scripts and use the network, and writes its results only there. The user approves this once per folder.",
      },
      share: {
        type: "array",
        maxItems: 8,
        items: { type: "string", maxLength: 200 },
        description: "With check: folders of the project that Git ignores and the worktree lacks, such as var, .venv or node_modules. They are linked, not copied: the agent reads the real data, and what it writes there changes it. They never become part of the change and are never deleted.",
      },
      commit: {
        type: "string",
        pattern: "^[0-9a-fA-F]{4,64}$",
        description: "Without check and output: the full or short hex SHA of a commit to read, such as 1a2b3c4, not a branch name. A background agent then reads exactly that commit in a temporary worktree instead of the live folder, for example for a review. Folders that Git ignores, such as node_modules, are missing there.",
      },
      folder: {
        type: "string",
        description: "Full path of the project folder when it is not your current folder, such as one project in a folder of many. It must be inside your session's folder, or be a Git worktree of a repository there. Work that changes files needs a Git project.",
      },
      to: { type: "string", description: "Optional agent name from list_agents." },
      delegate: {
        type: "boolean",
        description: "Only for the lead: true lets the background agent of this task pass parts of it on. It needs a background pool where the user turned this on, and Claude Code or an agent with its own command in the config file. Off by default.",
      },
      difficulty: {
        enum: ["light", "standard", "hard"],
        description: "How hard the task is. It picks the model and effort the user set for the agent: light for lookups and small edits, standard by default, hard only for work that needs the strongest setup.",
      },
      reason: { type: "string", maxLength: 200, description: "Why the task needs difficulty hard. Required with hard." },
      later: {
        type: "boolean",
        description: "Only for the lead and background pools: true saves the task instead of starting it, for useful work that can wait. It starts by itself when a weekly limit would otherwise be lost, if the user turned that on, or when the user starts it. Any approval is asked for now. Do not wait for its result.",
      },
    },
    ["task"],
  ),
  tool(
    "rate_task",
    "Records the lead's latest assessment of a task it sent. A decision about a change records accepted, rework or rejected by itself. Use this to add the cause and a note, and to rate tasks without a change, such as reviews and research. It does not turn rework or rejected into accepted.",
    {
      id: { type: "string", description: "The task id returned by send_task." },
      outcome: { type: "string", enum: ["accepted", "rework", "rejected", "abandoned"] },
      cause: { type: "string", enum: ["none", "input", "card", "agent", "environment"] },
      note: { type: "string" },
    },
    ["id", "outcome", "cause"],
  ),
  tool(
    "wait_for_result",
    "Waits for the report of a task you sent. Call it again if the task is not finished yet.",
    { id: { type: "string", description: "The task id returned by send_task." } },
    ["id"],
  ),
  tool(
    "read_change",
    "Shows a finished change that waits for your decision: the list of changed files with the number of added and removed lines, then the patch, in pages of a fixed size, and a seal for decide_change. Commits of the agent and new, deleted, renamed and binary files are included. Read every page before you accept.",
    {
      id: { type: "string", description: "The task id returned by send_task." },
      file: { type: "string", description: "Only this file of the change, named as in the list of changed files. Needed for generated and lock files, which the list names but the patch leaves out." },
      offset: { type: "integer", minimum: 0, description: "Where the next page starts, as named by the last page. Keep file the same. Leave it out for the first page." },
    },
    ["id"],
  ),
  tool(
    "decide_change",
    "Decides about a finished change that a background agent made for you. Read the change with read_change first. An agent that Whipster started may only send the change of its own part back with redo; its lead accepts or rejects.",
    {
      id: { type: "string", description: "The task id returned by send_task." },
      verdict: {
        type: "string",
        enum: ["accept", "redo", "reject"],
        description: "accept brings the change into the project folder without a commit, redo sends it back to the agent, reject puts it aside.",
      },
      notes: { type: "string", maxLength: 6000, description: "Required with redo: what is wrong and what done looks like, in at most 6000 characters." },
      seal: {
        type: "string",
        description: "With accept: the seal from read_change. The change is refused when it is no longer the one you read, for example because tests wrote a file into its worktree. Without a seal the change is taken as it is now.",
      },
      override: {
        type: "string",
        maxLength: 2000,
        description: "Only with accept, when the report says that the check failed or could not run, or when an accept was refused because the files changed after the check: why you take the change without a passing check. Read the change and check it another way first. Whipster records the reason and shows it to the user. Without it such a change is refused.",
      },
    },
    ["id", "verdict"],
  ),
  tool("wait_for_task", "Waits for a task from another agent. Use it only when the user asks you to take tasks."),
  tool(
    "finish_task",
    "Ends the task you received and sends a report to the agent that passed it to you.",
    { report: { type: "string", description: "What you did, what you checked and what is left." } },
    ["report"],
  ),
];

function bridge() {
  const here = dirname(fileURLToPath(import.meta.url));
  const places = [process.env.WHIPSTER_HOME, here, join(homedir(), ".whipster")].filter(Boolean);
  for (const place of places) {
    try {
      return JSON.parse(readFileSync(join(place, "bridge.json"), "utf8"));
    } catch {
      continue;
    }
  }
  throw new Error("Whipster is not running.");
}

/** The calls without an answer yet, by the id of their request. */
const open = new Map();

function ask(body, signal) {
  return new Promise((resolve, reject) => {
    const { port, token } = bridge();
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const req = request({ host: "127.0.0.1", port, path: `/router/${client}`, method: "POST", headers }, (res) => {
      text(res).then((value) => {
        if (res.statusCode === 200) {
          resolve(JSON.parse(value));
        } else {
          reject(new Error(`Whipster answered ${res.statusCode}.`));
        }
      }, reject);
    });
    req.on("error", ({ code }) => reject(new Error(code === "ECONNREFUSED" ? "Whipster is not running." : CLOSED)));
    signal.addEventListener("abort", () => req.destroy(), { once: true });
    req.end(JSON.stringify(body));
  });
}

/** Gives no result when the client cancelled the call, because MCP wants no answer then. */
async function call({ name, arguments: args = {} }, id) {
  const gone = new AbortController();
  open.set(id, gone);
  try {
    const { WHIPSTER_RUN: started, WHIPSTER_DELEGATE: delegates, WHIPSTER_RUN_TOKEN: run } = process.env;
    if (started && !(delegates === "1" && run)) {
      throw new Error("This task was started by Whipster. Do it yourself.");
    }
    const reply = await ask({ tool: name, args, pid: process.ppid, cwd: process.cwd(), hash: HASH, ...(started ? { run } : {}) }, gone.signal);
    return { content: [{ type: "text", text: reply.text }], isError: reply.error };
  } catch (error) {
    return gone.signal.aborted ? undefined : { content: [{ type: "text", text: error.message }], isError: true };
  } finally {
    if (open.get(id) === gone) {
      open.delete(id);
    }
  }
}

const METHODS = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion: protocolVersion ?? PROTOCOL,
    capabilities: { tools: {} },
    serverInfo: { name: "whipster", version: "0.2.0" },
    instructions: INSTRUCTIONS,
  }),
  ping: () => ({}),
  "tools/list": () => ({ tools: TOOLS }),
  "tools/call": call,
};

function send(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

const input = createInterface({ input: process.stdin });

input.on("close", () => open.forEach((gone) => gone.abort()));

input.on("line", async (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    send({ id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  if (message.method === "notifications/cancelled") {
    open.get(message.params?.requestId)?.abort();
    return;
  }
  if (message.id === undefined) {
    return;
  }
  const method = Object.hasOwn(METHODS, message.method) ? METHODS[message.method] : undefined;
  if (method === undefined) {
    send({ id: message.id, error: { code: -32601, message: "Method not found" } });
    return;
  }
  const result = await method(message.params ?? {}, message.id);
  if (result !== undefined) {
    send({ id: message.id, result });
  }
});

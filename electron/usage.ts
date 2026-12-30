import manifest from "../package.json" with { type: "json" };
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { asObject, asString } from "../src/core/json.ts";
import { claudeReading, codexReading, grokReading, type Reading } from "../src/core/limits.ts";
import { quietly } from "../src/core/quietly.ts";
import { codexLineReader, parseLedger, parseUsageLine, readClaudeLine, recordUsage, type Ledger, type Prices, type UsageEntry } from "../src/core/usage.ts";
import { runCommand } from "./integrations.ts";
import { killTree } from "./jobs.ts";
import { readStored, writeJson } from "./store.ts";

const COMMAND_TIMEOUT_MS = 20_000;
const EXIT_GRACE_MS = 1000;
const CLAUDE_COMMAND = 'claude -p "/usage" --output-format json --setting-sources "" --no-session-persistence';

export type LoggedClient = "claude" | "codex";

interface KnownFile {
  readonly size: number;
  readonly entries: readonly UsageEntry[];
}

const FOLDERS: Readonly<Record<LoggedClient, readonly string[]>> = {
  claude: [".claude", "projects"],
  codex: [".codex", "sessions"],
};

async function readEntries(path: string, client: LoggedClient): Promise<readonly UsageEntry[]> {
  const read = client === "claude" ? readClaudeLine : codexLineReader(path);
  const entries: UsageEntry[] = [];
  for await (const line of createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity })) {
    const entry = read(line);
    if (entry !== null) {
      entries.push(entry);
    }
  }
  return entries;
}

export class UsageLogs {
  private readonly known = new Map<string, KnownFile>();
  private readonly home: string;

  constructor(home: string) {
    this.home = home;
  }

  async read(clients: readonly LoggedClient[], since: number): Promise<readonly UsageEntry[]> {
    const groups = await Array.fromAsync(clients, (client) => this.readClient(client, since));
    return groups.flat();
  }

  private async readClient(client: LoggedClient, since: number): Promise<readonly UsageEntry[]> {
    const folder = join(this.home, ...FOLDERS[client]);
    const names = await readdir(folder, { recursive: true }).catch(() => []);
    const logs = names.filter((name) => name.endsWith(".jsonl")).map((name) => join(folder, name));
    const groups = await Array.fromAsync(logs, (path) => this.readFile(path, client, since).catch(() => []));
    return groups.flat();
  }

  private async readFile(path: string, client: LoggedClient, since: number): Promise<readonly UsageEntry[]> {
    const { size, mtimeMs } = await stat(path);
    if (mtimeMs < since) {
      return [];
    }
    const known = this.known.get(path);
    if (known?.size === size) {
      return known.entries;
    }
    const entries = await readEntries(path, client);
    this.known.set(path, { size, entries });
    return entries;
  }
}

/** Adds new entries to the saved usage. When it cannot be saved, the log says so and the usage is still returned. */
export function keepUsage(path: string, entries: readonly UsageEntry[], prices: Prices, since: number): Ledger {
  const ledger = recordUsage(parseLedger(readStored(path)), entries, prices, since);
  quietly(() => writeJson(path, ledger));
  return ledger;
}

export async function readClaudeLimit(cwd: string, command = CLAUDE_COMMAND): Promise<Reading | null> {
  const startedAt = Date.now();
  const output = await runCommand(command, cwd);
  return claudeReading(asString(asObject(JSON.parse(output)).result), startedAt);
}

interface Question {
  readonly hello: object;
  readonly ready: readonly object[];
  readonly ask: object;
}

function askTool(command: string, cwd: string, { hello, ready, ask }: Question): Promise<unknown> {
  return new Promise((resolve) => {
    const detached = process.platform !== "win32";
    const child = spawn(command, { shell: true, cwd, windowsHide: true, detached, stdio: ["pipe", "pipe", "ignore"] });
    const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    const finish = (result: unknown) => {
      clearTimeout(timer);
      clearTimeout(leaving);
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) {
        leaving = setTimeout(() => killTree(child), EXIT_GRACE_MS);
      }
      resolve(result);
    };
    let leaving: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => finish(null), COMMAND_TIMEOUT_MS);
    child.on("error", () => finish(null));
    child.on("close", () => finish(null));
    child.stdin.on("error", () => finish(null));
    createInterface({ input: child.stdout }).on("line", (line) => {
      const message = parseUsageLine(line);
      if (message.id === 1) {
        ready.forEach(send);
        send({ id: 2, ...ask });
      }
      if (message.id === 2) {
        finish(message.result);
      }
    });
    send({ id: 1, method: "initialize", params: hello });
  });
}

const ABOUT = { name: "whipster", title: "Whipster", version: manifest.version };

export async function readCodexLimit(cwd: string, command = "codex app-server"): Promise<Reading | null> {
  const result = await askTool(command, cwd, {
    hello: { clientInfo: ABOUT },
    ready: [{ method: "initialized" }],
    ask: { method: "account/rateLimits/read", params: null },
  });
  return codexReading(result, Date.now());
}

export async function readGrokLimit(cwd: string, command = "grok agent --no-leader stdio"): Promise<Reading | null> {
  const result = await askTool(command, cwd, {
    hello: { protocolVersion: 1, clientCapabilities: {}, clientInfo: ABOUT },
    ready: [],
    ask: { method: "_x.ai/billing", params: {} },
  });
  return grokReading(result, Date.now());
}

const CC_SWITCH_GROUPS = `
  SELECT date(created_at, 'unixepoch', 'localtime') AS day, app_type AS app, model, input_token_semantics AS cacheInside,
    count(*) AS requests, sum(input_tokens) AS input, sum(output_tokens) AS output, sum(cache_read_tokens) AS cacheRead,
    sum(cache_creation_tokens) AS cacheWrite, sum(CAST(total_cost_usd AS REAL) * CAST(cost_multiplier AS REAL)) AS cost
  FROM proxy_request_logs WHERE status_code < 400 GROUP BY 1, 2, 3, 4
  UNION ALL
  SELECT date AS day, app_type AS app, model, input_token_semantics AS cacheInside, request_count AS requests, input_tokens AS input,
    output_tokens AS output, cache_read_tokens AS cacheRead, cache_creation_tokens AS cacheWrite, CAST(total_cost_usd AS REAL) AS cost
  FROM usage_daily_rollups`;

export function readCcSwitch(home: string): readonly unknown[] {
  try {
    const db = new DatabaseSync(join(home, ".cc-switch", "cc-switch.db"), { readOnly: true });
    try {
      return db.prepare(CC_SWITCH_GROUPS).all();
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

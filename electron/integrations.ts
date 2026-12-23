import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { addHooks, hasHooks, HOOK_FILE, removeHooks, type HookClient } from "../src/core/connect.ts";
import { asObject } from "../src/core/json.ts";
import { CLIENTS, type Client } from "../src/core/types.ts";
import { backup, readJson, writeJson } from "./store.ts";

const MCP_FILE = "whipster-mcp.mjs";
const COMMAND_TIMEOUT_MS = 30_000;
export const NO_NODE = "Node.js was not found. Whipster's hooks need it: install it from https://nodejs.org and connect again.";
export type RouterClient = Exclude<Client, "opencode">;

export interface Places {
  readonly home: string;
  readonly data: string;
  readonly bridge: string;
}

export function configPath(client: Client, home: string): string {
  switch (client) {
    case "claude":
      return join(home, ".claude", "settings.json");
    case "codex":
      return join(home, ".codex", "hooks.json");
    case "grok":
      return join(home, ".grok", "hooks", "whipster.json");
    default:
      return join(home, ".config", "opencode", "plugins", "whipster.js");
  }
}

export function refreshHook(places: Places): string {
  const target = join(places.data, HOOK_FILE);
  mkdirSync(places.data, { recursive: true });
  copyFileSync(join(places.bridge, HOOK_FILE), target);
  copyFileSync(join(places.bridge, MCP_FILE), join(places.data, MCP_FILE));
  return target;
}

export function connect(client: Client, places: Places): void {
  const path = configPath(client, places.home);
  if (client === "opencode") {
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(join(places.bridge, "whipster-opencode.js"), path);
    return;
  }
  const next = addHooks(readJson(path), client, refreshHook(places));
  backup(path);
  writeJson(path, next);
}

export function upgradeHooks(places: Places): readonly Client[] {
  const hooked = CLIENTS.filter((client): client is HookClient => client !== "opencode" && isConnected(client, places.home));
  return hooked.filter((client) => {
    const path = configPath(client, places.home);
    try {
      const current = readJson(path);
      const next = addHooks(current, client, join(places.data, HOOK_FILE));
      if (JSON.stringify(next) === JSON.stringify(current)) {
        return false;
      }
      backup(path);
      writeJson(path, next);
      return true;
    } catch {
      return false;
    }
  });
}

export function disconnect(client: Client, places: Places): void {
  const path = configPath(client, places.home);
  if (client === "opencode" || client === "grok") {
    rmSync(path, { force: true });
    return;
  }
  const next = removeHooks(readJson(path));
  backup(path);
  writeJson(path, next);
}

function isConnected(client: Client, home: string): boolean {
  const path = configPath(client, home);
  if (client === "opencode") {
    return existsSync(path);
  }
  try {
    return hasHooks(readJson(path));
  } catch {
    return false;
  }
}

export function connections(home: string): Record<Client, boolean> {
  return Object.fromEntries(CLIENTS.map((client) => [client, isConnected(client, home)])) as Record<Client, boolean>;
}

export function routerCommand(client: RouterClient, wanted: boolean, places: Places): string {
  const scope = client === "codex" ? "" : " --scope user";
  if (!wanted) {
    return `${client} mcp remove${scope} whipster`;
  }
  const script = join(places.data, MCP_FILE).replaceAll("\\", "/");
  return `${client} mcp add${scope} whipster -- node "${script}" ${client}`;
}

export function runCommand(command: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, [], { shell: true, cwd, windowsHide: true, timeout: COMMAND_TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error === null) {
        resolve(stdout);
      } else {
        reject(new Error(stderr.trim() || error.message));
      }
    });
    child.stdin?.end();
  });
}

function hasRouter(client: Client, home: string): boolean {
  if (client === "opencode") {
    return isConnected(client, home);
  }
  try {
    return client === "claude"
      ? "whipster" in asObject(readJson(join(home, ".claude.json")).mcpServers)
      : /^\[mcp_servers\.whipster\]/mu.test(readFileSync(join(home, `.${client}`, "config.toml"), "utf8"));
  } catch {
    return false;
  }
}

export function routerConnections(home: string): Record<Client, boolean> {
  return Object.fromEntries(CLIENTS.map((client) => [client, hasRouter(client, home)])) as Record<Client, boolean>;
}

export function hasNode(cwd: string, run: typeof runCommand = runCommand): Promise<boolean> {
  return run("node --version", cwd).then(
    () => true,
    () => false,
  );
}

export async function connectAll(clients: readonly Client[], places: Places, run: typeof runCommand = runCommand): Promise<readonly string[]> {
  if (!(await hasNode(places.data, run))) {
    return [NO_NODE];
  }
  const problems = await Promise.all(
    clients.map(async (client) => {
      try {
        if (!isConnected(client, places.home)) {
          connect(client, places);
        }
        if (client !== "opencode" && !hasRouter(client, places.home)) {
          await run(routerCommand(client, true, places), places.data);
        }
        return "";
      } catch (error) {
        return `${client} is not fully connected: ${String(error)}`;
      }
    }),
  );
  return problems.filter((problem) => problem !== "");
}

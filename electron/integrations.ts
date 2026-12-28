import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { addHooks, hasHooks, HOOK_FILE, removeHooks } from "../src/core/connect.ts";
import { asObject } from "../src/core/json.ts";
import { CLIENTS, type Client } from "../src/core/types.ts";
import { killTree } from "./jobs.ts";
import { backup, makePrivateFolder, readJson, writeJson } from "./store.ts";
import { tomlPaths } from "./toml.ts";

const MCP_FILE = "whipster-mcp.mjs";
const PLUGIN_FILE = "whipster-opencode.js";
const COMMAND_TIMEOUT_MS = 30_000;
const OUTPUT_LIMIT = 1024 * 1024;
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
  makePrivateFolder(places.data);
  copyFileSync(join(places.bridge, HOOK_FILE), target);
  copyFileSync(join(places.bridge, MCP_FILE), join(places.data, MCP_FILE));
  return target;
}

export function connect(client: Client, places: Places): void {
  const path = configPath(client, places.home);
  if (client === "opencode") {
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(join(places.bridge, PLUGIN_FILE), path);
    return;
  }
  const next = addHooks(readJson(path), client, refreshHook(places));
  backup(path);
  writeJson(path, next);
}

export function upgradeHooks(places: Places): readonly Client[] {
  return CLIENTS.filter((client) => isConnected(client, places.home)).filter((client) => {
    try {
      return upgrade(client, places);
    } catch {
      return false;
    }
  });
}

function upgrade(client: Client, places: Places): boolean {
  const path = configPath(client, places.home);
  if (client === "opencode") {
    const plugin = join(places.bridge, PLUGIN_FILE);
    if (readFileSync(plugin).equals(readFileSync(path))) {
      return false;
    }
    copyFileSync(plugin, path);
    return true;
  }
  const current = readJson(path);
  const next = addHooks(current, client, join(places.data, HOOK_FILE));
  if (JSON.stringify(next) === JSON.stringify(current)) {
    return false;
  }
  backup(path);
  writeJson(path, next);
  return true;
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

export function runCommand(command: string, cwd: string, timeoutMs = COMMAND_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { shell: true, cwd, windowsHide: true, detached: process.platform !== "win32" });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      killTree(child);
      child.stdout.destroy();
      child.stderr.destroy();
      reject(new Error(stderr.trim() || `Command timed out: ${command}`));
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (part: string) => {
      stdout = (stdout + part).slice(-OUTPUT_LIMIT);
    });
    child.stderr.setEncoding("utf8").on("data", (part: string) => {
      stderr = (stderr + part).slice(-OUTPUT_LIMIT);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(new Error(stderr.trim() || `Command failed: ${command}`));
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end();
  });
}

function hasRouterEntry(client: RouterClient, home: string): boolean {
  const path = client === "claude" ? join(home, ".claude.json") : join(home, `.${client}`, "config.toml");
  try {
    if (client === "claude") {
      return "whipster" in asObject(readJson(path).mcpServers);
    }
    return existsSync(path) && tomlPaths(readFileSync(path, "utf8")).some(([table, name]) => table === "mcp_servers" && name === "whipster");
  } catch (error) {
    throw new Error(`${path} cannot be read, so the router was not added: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

function hasRouter(client: Client, home: string): boolean {
  if (client === "opencode") {
    return isConnected(client, home);
  }
  try {
    return hasRouterEntry(client, home);
  } catch {
    return false;
  }
}

export async function addRouter(client: RouterClient, places: Places, run: typeof runCommand = runCommand): Promise<void> {
  if (!hasRouterEntry(client, places.home)) {
    await run(routerCommand(client, true, places), places.data);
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
        } else {
          upgrade(client, places);
        }
        if (client !== "opencode") {
          await addRouter(client, places, run);
        }
        return "";
      } catch (error) {
        return `${client} is not fully connected: ${String(error)}`;
      }
    }),
  );
  return problems.filter((problem) => problem !== "");
}

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { endTree } from "./demo-processes.mjs";
import { FLOW, PROJECTS, TASKS, USED } from "./demo-scenario.mjs";

export const AGENTS = ["claude", "codex", "grok"];
const DAY_MS = 86_400_000;
const START_MS = 20_000;
const REMOVAL = { recursive: true, force: true, maxRetries: 12, retryDelay: 100 };
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
const SYSTEM_PROGRAMS = ["git", "ps", "sh"];
const SYSTEM_FOLDERS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const WINDOWS_ENDINGS = [".COM", ".EXE", ".BAT", ".CMD"];
const KEPT = new Set([
  "PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA",
  "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE",
]);

function put(path, content, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode });
}

/** Every folder of a demo lies inside its root, so removing the root removes the demo. */
export function placesOf(root) {
  return {
    root,
    data: join(root, "data"),
    person: join(root, "person"),
    bin: join(root, "bin"),
    temp: join(root, "temp"),
    projects: join(root, "projects"),
  };
}

function canRun(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

const foldersOf = (path = "") => path.split(delimiter).map((folder) => folder.replaceAll('"', "")).filter((folder) => isAbsolute(folder));
const filesOf = (name, platform) => (platform === "win32" ? WINDOWS_ENDINGS.map((ending) => `${name}${ending.toLowerCase()}`) : [name]);

function findCommand(name, folders, platform = process.platform) {
  return folders.flatMap((folder) => filesOf(name, platform).map((file) => join(folder, file))).find(canRun);
}

/** Git for Windows does not work outside its folder, so the demo takes the whole folder, but never one with real agents. */
function gitFolder(path) {
  const found = foldersOf(path).find((folder) =>
    canRun(join(folder, "git.exe")) && [...AGENTS, "opencode"].every((name) => findCommand(name, [folder], "win32") === undefined));
  if (found === undefined) {
    throw new Error("The demo needs Git in a folder of PATH that holds no AI agents. Install Git for Windows from https://git-scm.com.");
  }
  return found;
}

function pathOf(kept, bin, platform) {
  if (platform !== "win32") {
    return bin;
  }
  const windows = kept.SYSTEMROOT ?? "C:\\Windows";
  const system = join(windows, "System32");
  return [bin, gitFolder(kept.PATH), system, windows, join(system, "Wbem"), join(system, "WindowsPowerShell", "v1.0")].join(delimiter);
}

function npmScript(base) {
  const folder = dirname(process.execPath);
  const inside = join("node_modules", "npm", "bin", "npm-cli.js");
  const command = findCommand("npm", foldersOf(base.PATH));
  const places = [base.npm_execpath, join(folder, inside), join(folder, "..", "lib", inside), command === undefined ? undefined : realpathSync(command)];
  return places.find((path) => path !== undefined && basename(path) === "npm-cli.js" && existsSync(path));
}

export function environmentOf(base, { root, data, person, bin, temp }, platform = process.platform) {
  const kept = Object.fromEntries(
    Object.entries(base)
      .map(([name, value]) => [name.toUpperCase(), value])
      .filter(([name, value]) => KEPT.has(name) && value !== undefined),
  );
  const access = kept.XAUTHORITY ?? (kept.DISPLAY !== undefined && base.HOME ? join(base.HOME, ".Xauthority") : undefined);
  return {
    ...kept,
    ...(access === undefined ? {} : { XAUTHORITY: access }),
    ...(platform === "win32" ? { PATHEXT: WINDOWS_ENDINGS.join(";") } : {}),
    PATH: pathOf(kept, bin, platform),
    HOME: person,
    USERPROFILE: person,
    APPDATA: join(person, "AppData", "Roaming"),
    LOCALAPPDATA: join(person, "AppData", "Local"),
    XDG_CONFIG_HOME: join(person, ".config"),
    XDG_CACHE_HOME: join(person, ".cache"),
    XDG_DATA_HOME: join(person, ".local", "share"),
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    GIT_CONFIG_NOSYSTEM: "1",
    NPM_CONFIG_GLOBALCONFIG: join(person, "npmrc"),
    NPM_CONFIG_UPDATE_NOTIFIER: "false",
    WHIPSTER_HOME: data,
    WHIPSTER_PERSON: person,
    WHIPSTER_DEMO: root,
    WHIPSTER_DEMO_NODE: process.execPath,
    WHIPSTER_DEMO_NPM: npmScript({ ...base, PATH: kept.PATH }) ?? "",
  };
}

export function setUsed({ bin }, used, pace = 1) {
  const tasks = Object.values(TASKS).map(({ text, workMs, tokens, report, files }) => ({ text, workMs: workMs * pace, tokens, report, files }));
  put(join(bin, "demo-tool.json"), JSON.stringify({ used, tasks }));
}

function addCommand(bin, name, { windows, posix }) {
  if (process.platform === "win32") {
    put(join(bin, `${name}.cmd`), `@"%WHIPSTER_DEMO_NODE%" ${windows} %*\r\n`);
  } else {
    put(join(bin, name), `#!/bin/sh\nexec "$WHIPSTER_DEMO_NODE" ${posix} "$@"\n`, 0o755);
  }
}

function addPrograms({ bin }, { PATH }) {
  if (process.platform === "win32") {
    addCommand(bin, "node", { windows: "" });
    return;
  }
  symlinkSync(process.execPath, join(bin, "node"));
  for (const name of SYSTEM_PROGRAMS) {
    const found = findCommand(name, [...foldersOf(PATH), ...SYSTEM_FOLDERS]);
    if (found === undefined) {
      throw new Error(`The demo needs ${name}, but it is not on PATH.`);
    }
    symlinkSync(found, join(bin, name));
  }
}

function addTools(places, base, env, pace) {
  if (env.WHIPSTER_DEMO_NPM === "") {
    throw new Error("The demo needs npm, but it was not found next to Node.js or on PATH.");
  }
  setUsed(places, USED, pace);
  copyFileSync(fileURLToPath(new URL("demo-tool.mjs", import.meta.url)), join(places.bin, "demo-tool.mjs"));
  addPrograms(places, base);
  addCommand(places.bin, "npm", { windows: '"%WHIPSTER_DEMO_NPM%"', posix: '"$WHIPSTER_DEMO_NPM"' });
  for (const name of AGENTS) {
    addCommand(places.bin, name, { windows: `"%~dp0demo-tool.mjs" ${name}`, posix: `"\${0%/*}/demo-tool.mjs" ${name}` });
  }
}

/** Looks a command up before it starts it, so that a real agent is never started, not even for this check. */
export function checkTools({ bin, temp }, env) {
  for (const name of AGENTS) {
    const found = findCommand(name, foldersOf(env.PATH));
    const isOwn = found !== undefined && dirname(found) === bin;
    const { stdout } = isOwn
      ? spawnSync(`${name} --demo-check`, { shell: true, env, cwd: temp, encoding: "utf8", windowsHide: true, timeout: START_MS })
      : { stdout: "" };
    if (stdout !== `${name} ${bin}`) {
      const reason = found === undefined || isOwn ? `cannot run in ${bin}` : `is ${found}`;
      const advice = "Programs must be allowed to run in the temporary folder, so it cannot be mounted with noexec. Set TMPDIR (TEMP on Windows) to another folder.";
      throw new Error(`The demo did not start, because "${name}" ${reason} instead of the made-up agent. ${advice}`);
    }
  }
}

function addPerson({ person }) {
  const hooks = { hooks: { Stop: [{ hooks: [{ type: "command", command: "whipster-hook.mjs" }] }] } };
  for (const path of [".claude/settings.json", ".codex/hooks.json", ".grok/hooks/whipster.json"]) {
    put(join(person, path), JSON.stringify(hooks));
  }
  put(join(person, ".gitconfig"), "[user]\n\tname = Demo\n\temail = demo@example.com\n[core]\n\tautocrlf = false\n");
  const models = ["claude-opus-5-5", "claude-sonnet-5-5"];
  const lines = Array.from({ length: 420 }, (_, index) =>
    JSON.stringify({
      type: "assistant",
      timestamp: new Date(Date.now() - (index % 7) * DAY_MS - index * 1000).toISOString(),
      message: {
        id: `m${index}`,
        model: models[index % 3 === 0 ? 1 : 0],
        usage: { input_tokens: 900, output_tokens: 2500 + (index % 7) * 900, cache_read_input_tokens: 190_000, cache_creation_input_tokens: 6000 },
      },
    }),
  );
  put(join(person, ".claude", "projects", "shop", "a.jsonl"), lines.join("\n"));
}

function addProjects({ projects }, env) {
  for (const [name, files] of Object.entries(PROJECTS)) {
    const folder = join(projects, name);
    for (const [path, content] of Object.entries(files)) {
      put(join(folder, path), content);
    }
    for (const args of [["init", "-q"], ["add", "-A"], ["commit", "-q", "-m", "Start"]]) {
      execFileSync("git", args, { cwd: folder, env, stdio: ["ignore", "ignore", "pipe"] });
    }
  }
}

function addConfig({ data, projects }) {
  const checks = Object.values(TASKS).map(({ check }) => `${join(projects, "coffee-shop")} $ ${check}`);
  const settings = { checks: Array.from(new Set(checks)), sound: false, startAtLogin: false };
  put(join(data, "config.json"), JSON.stringify({ settings, routing: { active: FLOW.id, flows: [FLOW] } }));
}

export function removeDemo({ root }) {
  rmSync(root, REMOVAL);
}

export function makeDemo({ base = process.env, pace = 1 } = {}) {
  const places = placesOf(realpathSync.native(mkdtempSync(join(tmpdir(), "whipster-demo-"))));
  try {
    const env = environmentOf(base, places);
    mkdirSync(places.temp);
    addTools(places, base, env, pace);
    checkTools(places, env);
    addPerson(places);
    addProjects(places, env);
    addConfig(places);
    return { ...places, env, pace };
  } catch (error) {
    removeDemo(places);
    throw error;
  }
}

async function runUntil(interrupted, program, args, { env, root }) {
  const startedAt = Date.now();
  const child = spawn(program, args, { env, stdio: "inherit" });
  const closed = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
  try {
    return await Promise.race([closed, interrupted]);
  } finally {
    await endTree(child, { root, startedAt });
  }
}

/** Runs a program in a new demo folder. Ends everything it started and removes the folder when it ends, also after Ctrl+C. */
export async function runInDemo(program, args, options) {
  const { promise: interrupted, resolve: interrupt } = Promise.withResolvers();
  const stop = () => interrupt(1);
  SIGNALS.forEach((signal) => process.on(signal, stop));
  try {
    const demo = makeDemo(options);
    try {
      return await runUntil(interrupted, program, args, demo);
    } finally {
      removeDemo(demo);
    }
  } finally {
    SIGNALS.forEach((signal) => process.off(signal, stop));
  }
}

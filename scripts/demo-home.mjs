import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FLOW, PROJECTS, TASKS, USED } from "./demo-scenario.mjs";

const DAY_MS = 86_400_000;
const REMOVAL = { recursive: true, force: true, maxRetries: 12, retryDelay: 100 };
const KEPT = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA",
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

export function environmentOf(base, { root, data, person, bin, temp }) {
  const kept = Object.fromEntries(
    Object.entries(base)
      .map(([name, value]) => [name.toUpperCase(), value])
      .filter(([name, value]) => KEPT.has(name) && value !== undefined),
  );
  const access = kept.XAUTHORITY ?? (kept.DISPLAY !== undefined && base.HOME ? join(base.HOME, ".Xauthority") : undefined);
  return {
    ...kept,
    ...(access === undefined ? {} : { XAUTHORITY: access }),
    PATH: [bin, dirname(process.execPath), kept.PATH].filter(Boolean).join(delimiter),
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
    NPM_CONFIG_UPDATE_NOTIFIER: "false",
    WHIPSTER_HOME: data,
    WHIPSTER_PERSON: person,
    WHIPSTER_DEMO: root,
  };
}

export function setUsed({ bin }, used, pace = 1) {
  const tasks = Object.values(TASKS).map(({ text, workMs, tokens, report, files }) => ({ text, workMs: workMs * pace, tokens, report, files }));
  put(join(bin, "demo-tool.json"), JSON.stringify({ used, tasks }));
}

function addTools(places, pace) {
  setUsed(places, USED, pace);
  copyFileSync(fileURLToPath(new URL("demo-tool.mjs", import.meta.url)), join(places.bin, "demo-tool.mjs"));
  for (const name of ["claude", "codex", "grok"]) {
    put(join(places.bin, `${name}.cmd`), `@node "%~dp0demo-tool.mjs" ${name} %*\r\n`);
    put(join(places.bin, name), `#!/bin/sh\nexec node "$(dirname "$0")/demo-tool.mjs" ${name} "$@"\n`, 0o755);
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
    addTools(places, pace);
    addPerson(places);
    addProjects(places, env);
    addConfig(places);
    return { ...places, env, pace };
  } catch (error) {
    removeDemo(places);
    throw error;
  }
}

/** Runs a program in a new demo folder and removes the folder when the program ends, also after Ctrl+C. */
export async function runInDemo(program, args, options) {
  const demo = makeDemo(options);
  const signals = ["SIGINT", "SIGTERM"];
  let stop = () => {};
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(program, args, { env: demo.env, stdio: "inherit" });
      stop = () => child.kill();
      signals.forEach((signal) => process.on(signal, stop));
      child.on("error", reject);
      child.on("close", (code) => resolve(code ?? 1));
    });
  } finally {
    signals.forEach((signal) => process.off(signal, stop));
    removeDemo(demo);
  }
}

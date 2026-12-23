import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const START_MS = 60_000;
const STAY_MS = 15_000;
const STOP_MS = 10_000;
const KEPT = new Set(["PATH", "USER", "LOGNAME", "LANG"]);
const HOOKS = { claude: [".claude", "settings.json"], codex: [".codex", "hooks.json"] };

const home = mkdtempSync(join(tmpdir(), "whipster-headless-"));
const kept = Object.entries(process.env).filter(([name]) => KEPT.has(name));
const args = ["--headless", "--connect", "claude,codex", "--ozone-platform=headless"];
const child = spawn(resolve(process.argv[2]), args, {
  cwd: home,
  detached: true,
  env: { ...Object.fromEntries(kept), HOME: home, SHELL: "/bin/bash" },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
let failure = null;
for (const stream of [child.stdout, child.stderr]) {
  stream.setEncoding("utf8").on("data", (text) => {
    log += text;
    process.stdout.write(text);
  });
}
child.on("error", (error) => {
  failure = error;
});

function ensure(condition, problem) {
  if (!condition) {
    throw new Error(problem);
  }
}

function ended() {
  return failure !== null || child.exitCode !== null || child.signalCode !== null;
}

function ensureRunning() {
  ensure(!ended(), `Whipster ended early: ${failure ?? `exit code ${child.exitCode}, signal ${child.signalCode}`}`);
}

async function until(ready, deadline, problem) {
  if (ready()) {
    return;
  }
  ensure(Date.now() < deadline, problem);
  await sleep(250);
  await until(ready, deadline, problem);
}

function processes() {
  const all = readdirSync("/proc")
    .filter((name) => /^\d+$/u.test(name))
    .flatMap((name) => {
      try {
        const status = readFileSync(`/proc/${name}/status`, "utf8");
        const command = readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").join(" ").trim();
        const parent = Number(/^PPid:\s+(\d+)/mu.exec(status)?.[1]);
        const depth = /^NSpid:\s+(.+)$/mu.exec(status)?.[1].split(/\s+/u).length ?? 1;
        return [{ pid: Number(name), parent, command, depth }];
      } catch {
        return [];
      }
    });
  const family = new Set([child.pid]);
  const grow = () => {
    const size = family.size;
    all.filter(({ parent }) => family.has(parent)).forEach(({ pid }) => family.add(pid));
    return family.size > size;
  };
  while (grow());
  return all.filter(({ pid }) => family.has(pid));
}

function post(port, headers, body) {
  return fetch(`http://127.0.0.1:${port}/hook/claude`, { method: "POST", headers, body: JSON.stringify(body) });
}

async function checkBridge() {
  const { port, token } = JSON.parse(readFileSync(join(home, ".whipster", "bridge.json"), "utf8"));
  const stranger = await post(port, {}, {});
  ensure(stranger.status === 401, `A request without a token got ${stranger.status} instead of 401`);
  const started = Date.now();
  const reply = await post(
    port,
    { authorization: `Bearer ${token}`, "x-entrypoint": "claude-desktop" },
    {
      hook_event_name: "PermissionRequest",
      session_id: "headless-check",
      cwd: home,
      tool_name: "Bash",
      tool_input: { command: "rm -rf build" },
      pid: process.pid,
    },
  );
  const text = await reply.text();
  ensure(reply.status === 200 && text !== "", `A permission request got ${reply.status} "${text}"`);
  const { decision } = JSON.parse(text).hookSpecificOutput;
  ensure(decision.behavior === "deny" && decision.message.includes("without a window"), `A permission request got ${text}`);
  ensure(Date.now() - started < 10_000, "A permission request waited instead of being denied at once");
  console.log("Bridge: refuses a request without a token and denies at once what nobody can approve");
}

async function checkConnect(deadline) {
  const clients = Object.entries(HOOKS);
  const reported = (client) => log.includes(`${client} is not fully connected`) || new RegExp(`Connected: .*${client}`, "u").test(log);
  await until(() => ended() || clients.every(([client]) => reported(client)), deadline, "The log does not say how connecting the tools ended");
  ensureRunning();
  for (const [client, path] of clients) {
    const file = join(home, ...path);
    ensure(existsSync(file) && readFileSync(file, "utf8").includes("whipster-hook.mjs"), `${client} has no Whipster hooks`);
  }
  console.log("Connect: claude and codex have their hooks and the log says how it ended");
}

function checkSandbox() {
  const running = processes();
  running.forEach(({ pid, depth, command }) => console.log(`${pid} (pid namespaces: ${depth}) ${command}`));
  ensure(!running.some(({ command }) => command.includes("--no-sandbox")), "Whipster runs with --no-sandbox");
  const own = /^NSpid:\s+(.+)$/mu.exec(readFileSync("/proc/self/status", "utf8"))?.[1].split(/\s+/u).length ?? 1;
  const zygote = running.find(({ command, depth }) => command.includes("--type=zygote") && depth > own);
  ensure(zygote !== undefined, "No Chromium zygote runs in its own namespace, so the sandbox is off");
  console.log(`Sandbox: on, zygote ${zygote.pid} has its own namespace`);
}

async function stop() {
  const family = processes().map(({ pid }) => pid);
  process.kill(-child.pid, "SIGTERM");
  const left = () => family.filter((pid) => existsSync(`/proc/${pid}`));
  await until(() => ended() && left().length === 0, Date.now() + STOP_MS, "Whipster did not stop after SIGTERM");
  console.log(`Stop: ended after SIGTERM, exit code ${child.exitCode}, signal ${child.signalCode}`);
}

function killGroup() {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") {
      throw error;
    }
  }
}

try {
  const deadline = Date.now() + START_MS;
  await until(() => ended() || log.includes("Whipster runs without a window."), deadline, "Whipster did not report its start");
  ensureRunning();
  await checkBridge();
  await checkConnect(deadline);
  checkSandbox();
  await sleep(STAY_MS);
  ensureRunning();
  await checkBridge();
  await stop();
} finally {
  if (child.pid !== undefined) {
    killGroup();
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

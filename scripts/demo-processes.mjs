import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const GRACE_MS = 3000;
const LIMIT_MS = 20_000;
const RETRY_MS = 100;
const OPTIONS = { windowsHide: true, timeout: 15_000, maxBuffer: 64 * 1024 * 1024 };
const WINDOWS_LIST = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,CommandLine | Where-Object { $_.CreationDate } | ForEach-Object {
  $started = [long][Math]::Floor(($_.CreationDate.ToUniversalTime().Ticks - 621355968000000000) / 10000)
  "$($_.ProcessId) $($_.ParentProcessId) $started $($_.CommandLine -replace '\\s+', ' ')"
}`;

const execute = promisify(execFile);

function textOf(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function linuxProcesses(root) {
  return readdirSync("/proc").filter((name) => /^\d+$/u.test(name)).flatMap((name) => {
    const stat = textOf(`/proc/${name}/stat`);
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (stat === "" || fields[0] === "Z" || fields[0] === "X") {
      return [];
    }
    const isMarked = textOf(`/proc/${name}/environ`).split("\0").includes(`WHIPSTER_DEMO=${root}`) ||
      textOf(`/proc/${name}/cmdline`).includes(`--user-data-dir=${root}`);
    return [{ pid: Number(name), parent: Number(fields[1]), started: Number(fields[19]), isMarked }];
  });
}

async function windowsProcesses(root) {
  const { stdout } = await execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_LIST], OPTIONS);
  return Array.from(stdout.matchAll(/^(\d+) (\d+) (\d+) ?(.*?)\r?$/gmu), ([, pid, parent, started, line]) => {
    const command = line.replaceAll('"', "");
    const isMarked = command.includes(`--user-data-dir=${root}`) || command.includes(`${root}\\bin\\`);
    return { pid: Number(pid), parent: Number(parent), started: Number(started), isMarked };
  });
}

async function otherProcesses(root) {
  const { stdout } = await execute("ps", ["-axEww", "-o", "pid=,ppid=,lstart=,command="], { ...OPTIONS, env: { ...process.env, LC_ALL: "C" } });
  return Array.from(stdout.matchAll(/^\s*(\d+)\s+(\d+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/gmu), ([, pid, parent, started, command]) => {
    const isMarked = command.includes(`WHIPSTER_DEMO=${root}`) || command.includes(`--user-data-dir=${root}`);
    return { pid: Number(pid), parent: Number(parent), started: Date.parse(started), isMarked };
  });
}

function processesOf(root) {
  switch (process.platform) {
    case "linux":
      return linuxProcesses(root);
    case "win32":
      return windowsProcesses(root);
    default:
      return otherProcesses(root);
  }
}

/**
 * The running processes of a demo: marked ones, ones found before and everything they started.
 * `known` holds the start time of every process found so far, because a system gives the number of an ended process to a new one.
 */
export function familyOf(processes, known) {
  const running = new Map(processes.map((item) => [item.pid, item]));
  const family = new Map();
  const isChild = ({ parent, started }) => {
    const birth = known.get(parent);
    const current = running.get(parent);
    return birth !== undefined && started >= birth && (current === undefined || current.started === birth);
  };
  let size;
  do {
    ({ size } = family);
    for (const item of processes) {
      if (!family.has(item.pid) && (item.isMarked || known.get(item.pid) === item.started || isChild(item))) {
        family.set(item.pid, item);
        known.set(item.pid, item.started);
      }
    }
  } while (family.size > size);
  return Array.from(family.values());
}

function end(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH" && error.code !== "EPERM") {
      throw error;
    }
  }
}

/** Ends a program and everything it started, also in other process groups, and returns when nothing of it runs. */
export async function endTree(child, { root, startedAt }) {
  const known = new Map(child.pid === undefined ? [] : [[child.pid, startedAt]]);
  const asked = new Set();
  const start = Date.now();
  const round = async () => {
    const processes = await processesOf(root);
    const own = processes.find(({ pid }) => pid === child.pid);
    if (own !== undefined && child.exitCode === null && child.signalCode === null) {
      known.set(child.pid, own.started);
    }
    const family = familyOf(processes, known);
    if (family.length === 0) {
      return;
    }
    const waited = Date.now() - start;
    if (waited > LIMIT_MS) {
      throw new Error(`These processes of the demo did not end: ${family.map(({ pid }) => pid).join(", ")}`);
    }
    for (const { pid, started } of family) {
      const key = `${pid}@${started}`;
      if (waited > GRACE_MS) {
        end(pid, "SIGKILL");
      } else if (!asked.has(key)) {
        asked.add(key);
        end(pid, "SIGTERM");
      }
    }
    await sleep(RETRY_MS);
    await round();
  };
  await round();
}

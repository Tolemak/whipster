import { execFile } from "node:child_process";

import { readFileSync } from "node:fs";

export type Run = (file: string, args: readonly string[]) => Promise<string>;

const TIMEOUT_MS = 8000;
const MAX_DEPTH = 24;
const BOOT_ID = "/proc/sys/kernel/random/boot_id";

const FOCUS = `
Add-Type -Namespace Whipster -Name Native -MemberDefinition '
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
'
foreach ($id in $ids) {
  $window = (Get-Process -Id $id -ErrorAction SilentlyContinue).MainWindowHandle
  if ($window -and $window -ne [IntPtr]::Zero) {
    if ([Whipster.Native]::IsIconic($window)) { [void][Whipster.Native]::ShowWindow($window, 9) }
    [Whipster.Native]::SetForegroundWindow($window)
    break
  }
}`;

const LIST = `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CreationDate |
  ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) @$(($_.CreationDate).Ticks) $($_.Name)" }`;

const LIST_COMMANDS = `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine |
  ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $($_.CommandLine -replace '\\s+', ' ')" }`;

type Chain = readonly [number, string][];

interface Process {
  readonly birth: string;
  readonly parent: number;
  readonly name: string;
}

export const run: Run = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => (error === null ? resolve(stdout) : reject(error)),
    );
  });

export function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The id of the current boot, or nothing when the system does not tell. Linux only. */
export function linuxBoot(readText: (path: string) => string): string {
  try {
    return readText(BOOT_ID).trim();
  } catch {
    return "";
  }
}

/** The boot and the moment a process started, or nothing when it ended. Linux only. */
export function linuxBirth(pid: number, readText: (path: string) => string): string {
  try {
    const stat = readText(`/proc/${pid}/stat`);
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[0] === "Z" ? "" : readText(BOOT_ID).trim() + ":" + fields[19];
  } catch {
    return "";
  }
}

function clientName(id: string): string {
  return id.split(/[-:]/u)[0] ?? "";
}

function agentOf(id: string, chain: Chain): number | undefined {
  const client = clientName(id);
  return chain.find(([, name]) => name.split(/[\\/]/u).at(-1)?.toLowerCase().startsWith(client))?.[0];
}

function parse(output: string): Map<number, Process> {
  const rows = output.matchAll(/^\s*(\d+)\s+(\d+)\s+(?:@(\d+)\s+)?(.+?)\s*$/gmu);
  return new Map(Array.from(rows, ([, pid, parent, birth, name]) => [Number(pid), { birth: birth ?? "", parent: Number(parent), name: name ?? "" }]));
}

function ancestors(processes: ReadonlyMap<number, Process>, pid: number): Chain {
  const chain: [number, string][] = [];
  let current = pid;
  while (chain.length < MAX_DEPTH) {
    const found = processes.get(current);
    if (found === undefined || found.name.toLowerCase() === "explorer.exe") {
      break;
    }
    chain.push([current, found.name]);
    current = found.parent;
  }
  return chain;
}

const powershell = (runner: Run, script: string) =>
  runner("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);

export class SessionWindows {
  private readonly births = new Map<string, string>();
  private readonly owners = new Map<string, Chain>();
  private readonly lookups = new Map<string, Promise<void>>();
  private readonly platform: NodeJS.Platform;
  private readonly runner: Run;
  private readonly alive: (pid: number) => boolean;
  private readonly readText: (path: string) => string;

  constructor(
    platform: NodeJS.Platform,
    runner: Run = run,
    alive: (pid: number) => boolean = isRunning,
    readText: (path: string) => string = (path) => readFileSync(path, "utf8"),
  ) {
    this.platform = platform;
    this.runner = runner;
    this.alive = alive;
    this.readText = readText;
  }

  /** Restored sessions, and whether a hook of their own has confirmed them. */
  private readonly restored = new Map<string, boolean>();
  private readonly replaced = new Set<string>();

  confirm(id: string): string[] {
    if (this.restored.has(id)) {
      this.restored.set(id, true);
      return [];
    }
    const pid = agentOf(id, this.owners.get(id) ?? []);
    const client = clientName(id);
    return Array.from(this.restored)
      .filter(([other, isConfirmed]) => !isConfirmed && (pid === undefined ? clientName(other) === client : this.identity(other)?.pid === pid))
      .map(([other]) => other);
  }

  isClosed(id: string): boolean {
    const agent = agentOf(id, this.owners.get(id) ?? []);
    return agent !== undefined && !this.isRunningAs(id, agent);
  }

  isTracked(id: string): boolean {
    const agent = agentOf(id, this.owners.get(id) ?? []);
    return agent !== undefined && this.isRunningAs(id, agent);
  }

  private isRunningAs(id: string, agent: number): boolean {
    return !this.replaced.has(id) && this.alive(agent);
  }

  forget(id: string): void {
    this.restored.delete(id);
    this.replaced.delete(id);
    this.owners.delete(id);
    this.births.delete(id);
  }

  ownerOf(id: string): string {
    const agent = agentOf(id, this.owners.get(id) ?? []);
    return agent === undefined ? "" : `${agent}@${this.births.get(id) ?? ""}`;
  }

  identity(id: string) {
    const pid = agentOf(id, this.owners.get(id) ?? []);
    const birth = this.births.get(id);
    return pid && birth ? { pid, birth } : undefined;
  }

  private birth(pid: number, processes: ReadonlyMap<number, Process>): string {
    return this.platform === "linux" ? linuxBirth(pid, this.readText) : (processes.get(pid)?.birth ?? "");
  }

  async restore(rows: readonly { id: string; pid: number; birth: string }[]): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    const processes = parse(await this.list(LIST, "pid=,ppid=,comm="));
    for (const { id, pid, birth } of rows) {
      const chain = ancestors(processes, pid);
      if (agentOf(id, chain) === pid && this.alive(pid) && birth === this.birth(pid, processes)) {
        this.owners.set(id, chain);
        this.restored.set(id, false);
        this.births.set(id, birth);
      }
    }
  }

  async hosts(id: string, program: RegExp): Promise<boolean> {
    const agent = agentOf(id, this.owners.get(id) ?? []);
    if (agent === undefined) {
      return false;
    }
    try {
      const processes = parse(await this.list(LIST_COMMANDS, "pid=,ppid=,command="));
      return Array.from(processes).some(
        ([pid, { name }]) => program.test(name) && ancestors(processes, pid).some(([owner]) => owner === agent),
      );
    } catch {
      return false;
    }
  }

  private list(script: string, columns: string): Promise<string> {
    return this.platform === "win32" ? powershell(this.runner, script) : this.runner("ps", ["-axo", columns]);
  }

  /** Tells whether another process than before runs the session now. */
  async remember(id: string, pid: number, restarted = false): Promise<boolean> {
    const isKnown = this.owners.has(id) && !restarted && this.restored.get(id) !== false && !this.isClosed(id);
    if (isKnown || !Number.isSafeInteger(pid) || pid <= 0) {
      return false;
    }
    const before = this.ownerOf(id);
    const lookup = this.lookups.get(id) ?? this.look(id, pid);
    this.lookups.set(id, lookup);
    await lookup;
    this.lookups.delete(id);
    const hasMoved = before !== "" && this.ownerOf(id) !== before;
    if (hasMoved) {
      this.restored.delete(id);
    }
    return hasMoved;
  }

  /** Matches the owners known at the call; compare `ownerOf` afterwards, because a hook may change them meanwhile. */
  async match(pid: number, ids: readonly string[]): Promise<readonly string[] | null> {
    if (!Number.isSafeInteger(pid) || pid <= 0) {
      return [];
    }
    const known = ids.map((id) => ({ id, owner: this.ownerOf(id), chain: this.owners.get(id) ?? [] }));
    const processes = await this.list(LIST, "pid=,ppid=,comm=").then(parse, () => new Map<number, Process>());
    const chain = ancestors(processes, pid);
    if (chain.length === 0) {
      return null;
    }
    const sessions = known.filter(({ id, owner }) => this.ownerOf(id) !== owner || this.isSameProcess(id, processes));
    const agent = agentOf(ids[0] ?? "", chain);
    const own = chain.slice(0, chain.findIndex(([owner]) => owner === agent) + 1 || 1);
    const groups = own.map(([ancestor]) =>
      sessions.filter((session) => session.chain.some(([owner]) => owner === ancestor)).map(({ id }) => id),
    );
    return groups.find((group) => group.length > 0) ?? [];
  }

  private isSameProcess(id: string, processes: ReadonlyMap<number, Process>): boolean {
    const owner = this.identity(id);
    if (owner === undefined) {
      return true;
    }
    const birth = this.birth(owner.pid, processes);
    if (birth !== "" && birth !== owner.birth) {
      this.replaced.add(id);
    }
    return birth === owner.birth;
  }

  private async look(id: string, pid: number): Promise<void> {
    try {
      const processes = parse(await this.list(LIST, "pid=,ppid=,comm="));
      const chain = ancestors(processes, pid);
      if (chain.length === 0) {
        this.owners.delete(id);
      } else {
        this.owners.set(id, chain);
        this.births.delete(id);
        this.replaced.delete(id);
        const agent = agentOf(id, chain);
        if (agent !== undefined) {
          this.births.set(id, this.birth(agent, processes));
        }
      }
    } catch {
      this.owners.delete(id);
    }
  }

  async show(id: string): Promise<boolean> {
    const owners = this.owners.get(id) ?? [];
    if (owners.length === 0) {
      return false;
    }
    try {
      if (this.platform === "win32") {
        const ids = owners.map(([pid]) => pid).join(",");
        return (await powershell(this.runner, `$ids = ${ids}${FOCUS}`)).trim() === "True";
      }
      const bundle = owners.map(([, name]) => /^.*?\.app(?=\/)/u.exec(name)?.[0]).find(Boolean);
      if (this.platform !== "darwin" || bundle === undefined) {
        return false;
      }
      await this.runner("open", [bundle]);
      return true;
    } catch {
      return false;
    }
  }
}

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { uptime } from "node:os";
import { asArray, asObject, asString } from "../src/core/json.ts";
import { isInside } from "../src/core/policy.ts";
import { quietly } from "../src/core/quietly.ts";
import { readJson, writeJson } from "./store.ts";
import { isRunning, linuxBirth } from "./windows.ts";

const LOOKUP_LIMIT_MS = 8000;
const START_SLACK_MS = 3000;

export interface Program {
  readonly pid: number;
  /** The folder whose files it may change. */
  readonly place: string;
  readonly at: number;
  /** The exact start on Linux, empty elsewhere. */
  readonly birth: string;
}

export interface System {
  readonly platform: NodeJS.Platform;
  readonly alive: (pid: number) => boolean;
  readonly readText: (path: string) => string;
  readonly run: (file: string, args: readonly string[]) => string;
  readonly bootedAt: () => number;
}

const SYSTEM: System = {
  platform: process.platform,
  alive: isRunning,
  readText: (path) => readFileSync(path, "utf8"),
  run: (file, args) =>
    execFileSync(file, args, {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
      stdio: ["ignore", "pipe", "ignore"],
      timeout: LOOKUP_LIMIT_MS,
      windowsHide: true,
    }),
  bootedAt: () => Date.now() - uptime() * 1000,
};

/** The start of a process, or null when the system does not tell. */
function startOf(pid: number, { platform, run }: System): number | null {
  try {
    if (platform !== "win32") {
      return Date.parse(run("ps", ["-o", "lstart=", "-p", String(pid)]).trim());
    }
    const script = `$found = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($found) { ([DateTimeOffset]$found.StartTime).ToUnixTimeMilliseconds() }`;
    return Number(run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]));
  } catch {
    return null;
  }
}

/**
 * Tells whether a program of an earlier run still runs, and not another one with its reused id. Outside Windows its whole group counts:
 * no new process gets the id of a group that still has a member, so a group without its first process is taken for the same one.
 */
export function isSameProgram({ pid, at, birth }: Program, system: System): boolean {
  const { platform, alive, readText, bootedAt } = system;
  if (at < bootedAt() || !alive(platform === "win32" ? pid : -pid)) {
    return false;
  }
  if (platform === "linux") {
    const current = linuxBirth(pid, readText);
    return current === "" || current === birth;
  }
  const start = startOf(pid, system);
  return start === null || Math.abs(start - at) <= START_SLACK_MS;
}

function parseProgram(value: unknown): readonly Program[] {
  const { pid, place, at, birth } = asObject(value);
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 1 || typeof at !== "number" || asString(place) === "") {
    return [];
  }
  return [{ pid, place: asString(place), at, birth: asString(birth) }];
}

/** The agents and checks at work, kept in a file, so that the next run of Whipster knows which of them outlived this one. */
export class ProgramFile {
  private readonly path: string;
  private readonly system: System;
  private readonly started = new Map<number, Program>();
  private left: readonly Program[] = [];

  constructor(path: string, system = SYSTEM) {
    this.path = path;
    this.system = system;
    quietly(() => {
      this.left = asArray(readJson(path).programs).flatMap(parseProgram);
    });
    this.dropEnded();
  }

  add(pid: number, place: string): void {
    const { platform, readText } = this.system;
    this.started.set(pid, { pid, place, at: Date.now(), birth: platform === "linux" ? linuxBirth(pid, readText) : "" });
    this.save();
  }

  delete(pid: number): void {
    this.started.delete(pid);
    this.save();
  }

  /** Tells whether a program of an earlier run may still change the files there. */
  isLeftIn(place: string): boolean {
    const isMeant = (program: Program) => isInside(program.place, place);
    if (this.left.some(isMeant)) {
      this.dropEnded();
    }
    return this.left.some(isMeant);
  }

  private dropEnded(): void {
    this.left = this.left.filter((program) => isSameProgram(program, this.system));
  }

  private save(): void {
    quietly(() => writeJson(this.path, { programs: [...this.left, ...this.started.values()] }));
  }
}

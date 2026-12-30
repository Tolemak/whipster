import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { uptime } from "node:os";
import { asArray, asObject, asString } from "../src/core/json.ts";
import { isInside } from "../src/core/policy.ts";
import { quietly } from "../src/core/quietly.ts";
import { readJson, writeJson } from "./store.ts";
import { isRunning, linuxBirth, linuxBoot, run as runLater } from "./windows.ts";

const LOOKUP_LIMIT_MS = 8000;
const START_SLACK_MS = 3000;
const FILE_TIMES_PER_MS = 10_000;
const FILE_TIME_EPOCH_MS = 11_644_473_600_000;

export interface Program {
  readonly pid: number;
  /** The folder whose files it may change. */
  readonly place: string;
  readonly at: number;
  /** The exact start as the system tells it, on Linux after the id of the boot. Empty when it is not known. */
  readonly birth: string;
}

export interface System {
  readonly platform: NodeJS.Platform;
  readonly alive: (pid: number) => boolean;
  readonly readText: (path: string) => string;
  readonly run: (file: string, args: readonly string[]) => string;
  readonly runLater: (file: string, args: readonly string[]) => Promise<string>;
  readonly bootedAt: () => number;
}

const SYSTEM: System = {
  platform: process.platform,
  alive: isRunning,
  readText: (path) => readFileSync(path, "utf8"),
  run: (file, args) =>
    execFileSync(file, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: LOOKUP_LIMIT_MS,
      windowsHide: true,
    }),
  runLater,
  bootedAt: () => Date.now() - uptime() * 1000,
};

/** The command that prints the start of a process as the system keeps it, the same text in every time zone and language. */
function startQuestion(pid: number, platform: NodeJS.Platform): [file: string, args: readonly string[]] {
  if (platform !== "win32") {
    return ["env", ["LC_ALL=C", "TZ=UTC", "ps", "-o", "lstart=", "-p", String(pid)]];
  }
  const script = `$found = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($found) { $found.StartTime.ToFileTimeUtc() }`;
  return ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]];
}

/** The start of a process as the system prints it, or null when the system does not tell. */
function startOf(pid: number, { platform, run }: System): string | null {
  try {
    return run(...startQuestion(pid, platform)).trim();
  } catch {
    return null;
  }
}

const timeOf = (start: string, platform: NodeJS.Platform) =>
  platform === "win32" ? Number(start) / FILE_TIMES_PER_MS - FILE_TIME_EPOCH_MS : Date.parse(`${start} UTC`);

/**
 * Tells whether a program still runs, and not another one with its reused id. Outside Windows its whole group counts:
 * no new process gets the id of a group that still has a member, so a group without its first process is taken for the same one.
 * The clock may jump, so it decides only where the exact start is not known.
 */
export function isSameProgram({ pid, at, birth }: Program, system: System): boolean {
  const { platform, alive, readText, bootedAt } = system;
  if (!alive(platform === "win32" ? pid : -pid)) {
    return false;
  }
  if (platform === "linux") {
    const current = linuxBirth(pid, readText);
    return current === "" ? birth.startsWith(linuxBoot(readText)) : current === birth;
  }
  const start = startOf(pid, system);
  if (start !== null && birth !== "") {
    return start === birth;
  }
  return at >= bootedAt() && (start === null || Math.abs(timeOf(start, platform) - at) <= START_SLACK_MS);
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
    const birth = platform === "linux" ? linuxBirth(pid, readText) || linuxBoot(readText) : "";
    const program = { pid, place, at: Date.now(), birth };
    this.started.set(pid, program);
    this.save();
    if (platform !== "linux") {
      void this.learnBirth(program);
    }
  }

  /** Forgets a program that ended, but outside Windows not before its whole group has ended. */
  end(pid: number): void {
    const program = this.started.get(pid);
    this.started.delete(pid);
    if (program !== undefined && this.system.platform !== "win32" && isSameProgram(program, this.system)) {
      this.left = [...this.left, program];
    }
    this.save();
  }

  /** Tells whether a program of an earlier run, or one left by a program that ended, may still change the files there. */
  isLeftIn(place: string): boolean {
    const isMeant = (program: Program) => isInside(program.place, place);
    if (this.left.some(isMeant)) {
      this.dropEnded();
      this.save();
    }
    return this.left.some(isMeant);
  }

  /** Adds the exact start when the system tells it, so that the program itself never waits for that. */
  private async learnBirth(program: Program): Promise<void> {
    const { platform, runLater: ask } = this.system;
    const birth = await ask(...startQuestion(program.pid, platform)).catch(() => "");
    if (this.started.get(program.pid) === program) {
      this.started.set(program.pid, { ...program, birth: birth.trim() });
      this.save();
    }
  }

  private dropEnded(): void {
    this.left = this.left.filter((program) => isSameProgram(program, this.system));
  }

  private save(): void {
    quietly(() => writeJson(this.path, { programs: [...this.left, ...this.started.values()] }));
  }
}

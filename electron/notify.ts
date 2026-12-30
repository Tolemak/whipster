import { spawn, type ChildProcess } from "node:child_process";
import { killTree } from "./jobs.ts";
import { ONLY_FROM_PATH, programOf, systemProgram } from "./lookup.ts";
import type { Message } from "./notices.ts";

const LIMIT_MS = 10_000;
const KILL_GRACE_MS = 2000;
const TASKKILL_LIMIT_MS = 5000;
export const QUEUE_LIMIT = 20;

export interface NotifierOptions {
  /** The value of `notify` in the config file, read again for every notice. */
  readonly command: () => unknown;
  readonly folder: string;
  readonly log: (line: string) => void;
  readonly limitMs?: number;
  /** Ends a command that reached the time limit. */
  readonly kill?: (child: ChildProcess) => void;
}

/** Kills a command and what it started, without waiting for the result. */
export function killNow(child: ChildProcess, platform = process.platform): void {
  if (child.pid === undefined) {
    return;
  }
  if (platform === "win32") {
    const args = ["/pid", String(child.pid), "/T", "/F"];
    spawn(systemProgram("taskkill", process.env), args, { windowsHide: true, stdio: "ignore", timeout: TASKKILL_LIMIT_MS }).on("error", () => {});
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    return;
  }
}

/** On Windows this has to wait: a taskkill in the background would end together with the app. */
function killAtQuit(child: ChildProcess): void {
  if (process.platform === "win32") {
    killTree(child);
  } else {
    killNow(child);
  }
}

function isCommand(value: unknown): value is readonly [string, ...string[]] {
  return Array.isArray(value) && value.every((word) => typeof word === "string") && value[0] !== "";
}

function causeOf(error: unknown): string {
  return `it could not start (${(error as NodeJS.ErrnoException).code ?? "unknown error"})`;
}

/** Passes notices to the command of the user, one at a time. A failure never reaches the caller. */
export class Notifier {
  private readonly options: NotifierOptions;
  private readonly logged = new Set<string>();
  private queue: Message[] = [];
  private isBusy = false;
  private child: ChildProcess | null = null;
  private isStopped = false;

  constructor(options: NotifierOptions) {
    this.options = options;
  }

  send(messages: readonly Message[]): void {
    if (this.isStopped || messages.length === 0 || this.command() === null) {
      return;
    }
    this.queue.push(...messages);
    if (this.queue.length > QUEUE_LIMIT) {
      this.queue = this.queue.slice(-QUEUE_LIMIT);
      this.report(`more than ${QUEUE_LIMIT} notices waited, so the oldest were dropped`);
    }
    this.next();
  }

  stop(): void {
    this.isStopped = true;
    this.queue = [];
    if (this.child !== null) {
      killAtQuit(this.child);
    }
  }

  private command(): readonly [string, ...string[]] | null {
    const value = this.options.command() ?? [];
    if (Array.isArray(value) && value.length === 0) {
      return null;
    }
    if (!isCommand(value)) {
      this.report("in config.json it has to be a list of texts: the program and its arguments");
      return null;
    }
    return value;
  }

  private next(): void {
    if (this.isBusy) {
      return;
    }
    const command = this.command();
    if (command === null) {
      this.queue = [];
      return;
    }
    const message = this.queue.shift();
    if (message !== undefined) {
      this.isBusy = true;
      this.run(command, message);
    }
  }

  private run([name, ...args]: readonly [string, ...string[]], message: Message): void {
    const env = { ...process.env, ...ONLY_FROM_PATH, WHIPSTER_RUN: "1" };
    const program = programOf(name, env, process.platform);
    if (program === null) {
      this.finish(causeOf({ code: "ENOENT" }));
      return;
    }
    try {
      const child = spawn(program, args, {
        cwd: this.options.folder,
        env,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["pipe", "ignore", "ignore"],
      });
      this.follow(child);
      child.stdin.on("error", () => {});
      child.stdin.end(`${JSON.stringify(message)}\n`);
    } catch (error) {
      this.finish(causeOf(error));
    }
  }

  private follow(child: ChildProcess): void {
    const limitMs = this.options.limitMs ?? LIMIT_MS;
    let lateCause: string | null = null;
    const end = (cause: string | null) => {
      clearTimeout(timer);
      if (this.child === child) {
        this.finish(lateCause ?? cause);
      }
    };
    let timer = setTimeout(() => {
      lateCause = `it reached the time limit of ${limitMs / 1000} s`;
      timer = setTimeout(() => end(null), KILL_GRACE_MS);
      (this.options.kill ?? killNow)(child);
    }, limitMs);
    this.child = child;
    child.on("error", (error) => {
      if (child.pid === undefined) {
        end(causeOf(error));
      }
    });
    child.on("exit", (code, signal) => {
      if (process.platform !== "win32") {
        killNow(child);
      }
      end(code === 0 ? null : `it ended with ${signal === null ? `exit code ${code}` : `signal ${signal}`}`);
    });
  }

  private finish(cause: string | null): void {
    this.child = null;
    this.isBusy = false;
    if (cause !== null && !this.isStopped) {
      this.report(cause);
    }
    this.next();
  }

  private report(cause: string): void {
    if (!this.logged.has(cause)) {
      this.logged.add(cause);
      this.options.log(`The notify command: ${cause}. This cause is logged once.`);
    }
  }
}

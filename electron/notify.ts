import { spawn, type ChildProcess } from "node:child_process";
import { killTree } from "./jobs.ts";
import { ONLY_FROM_PATH, programOf } from "./lookup.ts";
import type { Message } from "./notices.ts";

const LIMIT_MS = 10_000;
export const QUEUE_LIMIT = 20;

export interface NotifierOptions {
  /** The value of `notify` in the config file, read again for every notice. */
  readonly command: () => unknown;
  readonly folder: string;
  readonly log: (line: string) => void;
  readonly limitMs?: number;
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
      killTree(this.child);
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
    let isLate = false;
    const limitMs = this.options.limitMs ?? LIMIT_MS;
    const timer = setTimeout(() => {
      isLate = true;
      killTree(child);
    }, limitMs);
    this.child = child;
    child.on("error", (error) => {
      if (child.pid === undefined) {
        clearTimeout(timer);
        this.finish(causeOf(error));
      }
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      if (isLate) {
        this.finish(`it reached the time limit of ${limitMs / 1000} s`);
      } else {
        this.finish(code === 0 ? null : `it ended with ${signal === null ? `exit code ${code}` : `signal ${signal}`}`);
      }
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

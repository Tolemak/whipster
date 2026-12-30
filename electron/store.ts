import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isObject, type JsonObject } from "../src/core/json.ts";

const USED_ID = /"(?:id|parentId|rootId)"\s*:\s*"(\d+)"|"last"\s*:\s*(\d+)/gu;
const DAMAGED = ".damaged-";
const READ_TRIES = 10;
const READ_PAUSE_MS = 100;

export function readJson(path: string): JsonObject {
  return existsSync(path) ? parseJson(path, readFileSync(path, "utf8")) : {};
}

/** The object in a file, or an empty one when it cannot be read. */
export function readStored(path: string): JsonObject {
  try {
    return readJson(path);
  } catch {
    return {};
  }
}

function parseJson(path: string, text: string): JsonObject {
  const content = text.replace(/^\uFEFF/u, "");
  if (content.trim() === "") {
    return {};
  }
  const value: unknown = JSON.parse(content);
  if (!isObject(value)) {
    throw new Error(`${path} is not a JSON object`);
  }
  return value;
}

export function makePrivateFolder(path: string, platform = process.platform): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (platform === "win32") {
    return;
  }
  try {
    chmodSync(path, 0o700);
  } catch (error) {
    console.error(`${path} could not be made private: ${String(error)}`);
  }
}

export function writeJson(path: string, value: object): void {
  mkdirSync(dirname(path), { recursive: true });
  const target = existsSync(path) ? realpathSync(path) : path;
  const draft = `${target}.whipster.tmp`;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(draft, target);
}

/** Tries a failed save again until it works. Reports the first failure and the end of it, not every try. */
export function keeper(path: string, value: () => object, retryMs = 2000, onProblem: (problem: string | null) => void = () => {}): () => void {
  let timer: NodeJS.Timeout | undefined;
  let hasFailed = false;
  const report = (problem: string | null) => {
    if (hasFailed !== (problem !== null)) {
      hasFailed = problem !== null;
      onProblem(problem);
    }
  };
  const save = () => {
    clearTimeout(timer);
    try {
      writeJson(path, value());
    } catch (error) {
      timer = setTimeout(save, retryMs);
      report(String(error));
      return;
    }
    report(null);
  };
  return save;
}

/** The text of a file, or null when there is none. A file another program holds is tried again for a short time. */
function textAt(path: string, pauseMs: number): string | null {
  for (let tries = 1; ; tries += 1) {
    try {
      return readFileSync(path, "utf8");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return null;
      }
      if (tries === READ_TRIES) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseMs);
    }
  }
}

function lastIdIn(text: string): number {
  const ids = Array.from(text.matchAll(USED_ID), ([, id, last]) => Number(id ?? last));
  return ids.filter(Number.isSafeInteger).reduce((most, id) => Math.max(most, id), 0);
}

/** The highest task number in the damaged files kept earlier. One that cannot be read is named in the log and left out. */
function lastKeptId(path: string, pauseMs: number): number {
  const start = `${basename(path)}${DAMAGED}`;
  const folder = dirname(path);
  let last = 0;
  const attempt = (place: string, read: () => void) => {
    try {
      read();
    } catch (error) {
      console.error(`The task numbers in ${place} could not be read: ${String(error)}`);
    }
  };
  attempt(folder, () => {
    const names = existsSync(folder) ? readdirSync(folder) : [];
    for (const name of names.filter((item) => item.startsWith(start) && /^\d+$/u.test(item.slice(start.length)))) {
      const copy = join(folder, name);
      attempt(copy, () => {
        last = Math.max(last, lastIdIn(textAt(copy, pauseMs) ?? ""));
      });
    }
  });
  return last;
}

function setAside(path: string): string {
  let number = 1;
  while (existsSync(`${path}${DAMAGED}${number}`)) {
    number += 1;
  }
  const kept = `${path}${DAMAGED}${number}`;
  renameSync(path, kept);
  return kept;
}

/**
 * The saved tasks. A damaged file is moved aside before anything is saved, and its task numbers are not used again.
 * A file that cannot be read may be a good one, so nothing is moved or saved until the next start.
 */
export class TaskFile {
  readonly saved: JsonObject;
  readonly save: () => void;
  damaged: string | null = null;
  unread: string | null = null;
  unsaved: string | null = null;
  private readonly path: string;

  constructor(path: string, value: () => object, onChange: () => void, retryMs?: number, pauseMs = READ_PAUSE_MS) {
    this.path = path;
    const next = () => {
      this.free();
      return value();
    };
    const keep = keeper(path, next, retryMs, (problem) => {
      this.unsaved = problem;
      if (problem !== null) {
        console.error(`${path} could not be saved: ${problem}`);
      }
      onChange();
    });
    this.save = () => {
      if (this.unread === null) {
        keep();
      }
    };
    this.saved = this.read(pauseMs);
  }

  /** Whether the last save worked. */
  isStored(): boolean {
    return this.unread === null && this.unsaved === null;
  }

  private read(pauseMs: number): JsonObject {
    let text: string | null;
    try {
      text = textAt(this.path, pauseMs);
    } catch (error) {
      this.unread = String(error);
      console.error(`${this.path} could not be read, so it is left as it is and no tasks are saved until Whipster starts again: ${this.unread}`);
      return {};
    }
    if (text === null) {
      const last = lastKeptId(this.path, pauseMs);
      return last === 0 ? {} : { last, tasks: [] };
    }
    let reason = "it has no list of tasks";
    try {
      const found = parseJson(this.path, text);
      if (Array.isArray(found.tasks)) {
        return found;
      }
    } catch (error) {
      reason = String(error);
    }
    const saved = { last: Math.max(lastIdIn(text), lastKeptId(this.path, pauseMs)), tasks: [] };
    this.damaged = this.path;
    try {
      this.free();
      writeJson(this.path, saved);
    } catch (error) {
      reason = `${reason}; ${String(error)}`;
    }
    console.error(`The file with the tasks was damaged and is kept in ${this.damaged}: ${reason}`);
    return saved;
  }

  private free(): void {
    if (this.damaged === this.path && existsSync(this.path)) {
      this.damaged = setAside(this.path);
    }
  }
}

export function backup(path: string): void {
  if (existsSync(path)) {
    copyFileSync(path, `${path}.whipster.bak`);
  }
}

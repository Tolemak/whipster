import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isObject, type JsonObject } from "../src/core/json.ts";

const USED_ID = /"(?:id|parentId|rootId)"\s*:\s*"(\d+)"|"last"\s*:\s*(\d+)/gu;

export function readJson(path: string): JsonObject {
  if (!existsSync(path)) {
    return {};
  }
  const content = readFileSync(path, "utf8").replace(/^﻿/u, "");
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

function lastIdIn(path: string): number {
  try {
    const ids = Array.from(readFileSync(path, "utf8").matchAll(USED_ID), ([, id, last]) => Number(id ?? last));
    return ids.filter(Number.isSafeInteger).reduce((most, id) => Math.max(most, id), 0);
  } catch {
    return 0;
  }
}

function setAside(path: string): string {
  let number = 1;
  while (existsSync(`${path}.damaged-${number}`)) {
    number += 1;
  }
  const kept = `${path}.damaged-${number}`;
  renameSync(path, kept);
  return kept;
}

/** The saved tasks. A damaged file is moved aside before anything is saved, and its task numbers are not used again. */
export class TaskFile {
  readonly saved: JsonObject;
  readonly save: () => void;
  damaged: string | null = null;
  unsaved: string | null = null;
  private readonly path: string;

  constructor(path: string, value: () => object, onChange: () => void, retryMs?: number) {
    this.path = path;
    const next = () => {
      this.free();
      return value();
    };
    this.save = keeper(path, next, retryMs, (problem) => {
      this.unsaved = problem;
      if (problem !== null) {
        console.error(`${path} could not be saved: ${problem}`);
      }
      onChange();
    });
    this.saved = this.read();
  }

  private read(): JsonObject {
    if (!existsSync(this.path)) {
      return {};
    }
    let reason = "it has no list of tasks";
    try {
      const found = readJson(this.path);
      if (Array.isArray(found.tasks)) {
        return found;
      }
    } catch (error) {
      reason = String(error);
    }
    const saved = { last: lastIdIn(this.path), tasks: [] };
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

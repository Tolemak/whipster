import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isObject, type JsonObject } from "../src/core/json.ts";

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

export function keeper(path: string, value: () => object, retryMs = 2000): () => void {
  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    try {
      writeJson(path, value());
    } catch {
      timer = setTimeout(save, retryMs);
    }
  };
  return save;
}

export function backup(path: string): void {
  if (existsSync(path)) {
    copyFileSync(path, `${path}.whipster.bak`);
  }
}

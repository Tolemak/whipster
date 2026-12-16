import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

export function writeJson(path: string, value: object): void {
  mkdirSync(dirname(path), { recursive: true });
  const draft = `${path}.whipster.tmp`;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(draft, path);
}

export function backup(path: string): void {
  if (existsSync(path)) {
    copyFileSync(path, `${path}.whipster.bak`);
  }
}

import { existsSync } from "node:fs";
import { win32 } from "node:path";

const FULL_PATH = /^(?:[a-z]:[\\/]|[\\/]{2})/iu;
const DEFAULT_ROOT = "C:\\Windows";

export const ONLY_FROM_PATH: NodeJS.ProcessEnv = { NoDefaultCurrentDirectoryInExePath: "1" };

function valueOf(env: NodeJS.ProcessEnv, name: string): string {
  return Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1] ?? "";
}

export function systemProgram(name: string, env: NodeJS.ProcessEnv): string {
  const root = valueOf(env, "SYSTEMROOT");
  return win32.join(FULL_PATH.test(root) ? root : DEFAULT_ROOT, "System32", `${name}.exe`);
}

export function shellOf(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | true {
  if (platform !== "win32") {
    return true;
  }
  const shell = valueOf(env, "COMSPEC");
  return FULL_PATH.test(shell) ? shell : systemProgram("cmd", env);
}

export function programOf(
  name: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  exists: (file: string) => boolean = existsSync,
): string | null {
  if (platform !== "win32" || /[\\/:]/u.test(name)) {
    return name;
  }
  const folders = valueOf(env, "PATH")
    .split(win32.delimiter)
    .map((folder) => folder.replaceAll('"', ""))
    .filter((folder) => FULL_PATH.test(folder));
  const files = [...(win32.extname(name) === "" ? [] : [name]), `${name}.com`, `${name}.exe`];
  return folders.flatMap((folder) => files.map((file) => win32.join(folder, file))).find((file) => exists(file)) ?? null;
}

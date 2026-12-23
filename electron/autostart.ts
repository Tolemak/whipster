import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CLIENTS, type Client } from "../src/core/types.ts";

export const HIDDEN_FLAG = "--hidden";
export const HEADLESS_FLAG = "--headless";
export const CONNECT_FLAG = "--connect";

/** What the system needs to start the app at login: Electron's login item on Windows and macOS, a desktop entry on Linux. */
export type LoginStart =
  | { readonly kind: "item"; readonly openAtLogin: boolean; readonly args: readonly string[] }
  | { readonly kind: "entry"; readonly file: string; readonly content: string | null }
  | { readonly kind: "none" };

/** The settings and places that decide how the app starts with the system. */
export interface StartPlan {
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  readonly enabled: boolean;
  readonly home: string;
  readonly appImage: string | undefined;
}

export function loginStart({ platform, packaged, enabled, home, appImage }: StartPlan): LoginStart {
  if (!packaged) {
    return { kind: "none" };
  }
  if (platform === "win32" || platform === "darwin") {
    return { kind: "item", openAtLogin: enabled, args: platform === "win32" ? [HIDDEN_FLAG] : [] };
  }
  if (appImage === undefined || appImage === "") {
    return { kind: "none" };
  }
  const content = ["[Desktop Entry]", "Type=Application", "Name=Whipster", `Exec="${appImage}" ${HIDDEN_FLAG}`, "X-GNOME-Autostart-enabled=true", ""];
  return { kind: "entry", file: join(home, ".config", "autostart", "whipster.desktop"), content: enabled ? content.join("\n") : null };
}

export function writeEntry(file: string, content: string | null): void {
  if (content === null) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

export function startsHidden(argv: readonly string[], openedAtLogin: boolean, hideAtLogin: boolean): boolean {
  return hideAtLogin && (openedAtLogin || argv.includes(HIDDEN_FLAG));
}

/** Started without a tray or a panel, for a server with no desktop. */
export function runsHeadless(argv: readonly string[]): boolean {
  return argv.includes(HEADLESS_FLAG);
}

export function toolsToConnect(argv: readonly string[]): readonly Client[] {
  const lists = argv.flatMap((arg, index) => {
    if (arg === CONNECT_FLAG) {
      return [argv[index + 1] ?? ""];
    }
    return arg.startsWith(`${CONNECT_FLAG}=`) ? [arg.slice(CONNECT_FLAG.length + 1)] : [];
  });
  const names = lists.flatMap((list) => list.split(",")).map((name) => name.trim());
  const unknown = names.find((name) => !CLIENTS.some((client) => client === name));
  if (unknown !== undefined) {
    throw new Error(`${CONNECT_FLAG} takes ${CLIENTS.join(", ")}, separated by commas, not "${unknown}".`);
  }
  return CLIENTS.filter((client) => names.includes(client));
}

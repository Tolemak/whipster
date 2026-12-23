import { asArray, asObject, asString } from "./json.ts";
import { canonical, DEFAULT_RULES } from "./policy.ts";
import { SOURCES, type Settings, type Source, type SourceSettings } from "./types.ts";

const MAX_WHIPS = 5;
const CHECK_MARK = " $ ";
export const OWN_AGENTS: readonly string[] = ["browser", "web-fetch", "fork", "statusline-setup", "claude-code-guide"];

function sourcesFrom(value: unknown): Record<Source, SourceSettings> {
  const raw = asObject(value);
  const entries = SOURCES.map((source) => {
    const entry = asObject(raw[source]);
    const fallback = source === "claude-desktop";
    return [
      source,
      {
        approve: typeof entry.approve === "boolean" ? entry.approve : fallback,
        whip: typeof entry.whip === "boolean" ? entry.whip : fallback,
      },
    ] as const;
  });
  return Object.fromEntries(entries) as Record<Source, SourceSettings>;
}

function lines(value: unknown, fallback: readonly string[]): readonly string[] {
  if (!Array.isArray(value)) {
    return fallback;
  }
  return asArray(value)
    .filter((line): line is string => typeof line === "string")
    .map((line) => line.trim())
    .filter((line) => line !== "" && line !== "*");
}

export function checkLine(folder: string, command: string): string {
  return `${folder}${CHECK_MARK}${command}`;
}

export function isKnownCheck(checks: readonly string[], folder: string, command: string): boolean {
  return checks.some((line) => {
    const at = line.indexOf(CHECK_MARK);
    return at > 0 && canonical(line.slice(0, at)) === canonical(folder) && line.slice(at + CHECK_MARK.length) === command;
  });
}

export function isAllowedCommand({ askCommands, checks }: Pick<Settings, "askCommands" | "checks">, folder: string, command: string): boolean {
  return !askCommands || isKnownCheck(checks, folder, command);
}

export function parseSettings(value: unknown): Settings {
  const raw = asObject(value);
  const max = raw.maxWhips;
  const rolesDir = asString(raw.rolesDir).trim();
  return {
    ...(rolesDir === "" ? {} : { rolesDir }),
    sources: sourcesFrom(raw.sources),
    folders: lines(raw.folders, []),
    rules: lines(raw.rules, DEFAULT_RULES),
    ownAgents: lines(raw.ownAgents, OWN_AGENTS),
    checks: lines(raw.checks, []),
    askCommands: raw.askCommands !== false,
    whipMode: raw.whipMode === "manual" ? "manual" : "auto",
    maxWhips: typeof max === "number" && Number.isInteger(max) && max >= 1 && max <= MAX_WHIPS ? max : 3,
    turbo: raw.turbo === true,
    walking: raw.walking !== false,
    desktop: raw.desktop === true,
    sound: raw.sound !== false,
    startAtLogin: raw.startAtLogin !== false,
    hideAtLogin: raw.hideAtLogin !== false,
  };
}

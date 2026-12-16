import { asArray, asObject } from "./json.ts";
import { DEFAULT_RULES } from "./policy.ts";
import { SOURCES, type Settings, type Source, type SourceSettings } from "./types.ts";

const MAX_WHIPS = 5;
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

export function parseSettings(value: unknown): Settings {
  const raw = asObject(value);
  const max = raw.maxWhips;
  return {
    sources: sourcesFrom(raw.sources),
    folders: lines(raw.folders, []),
    rules: lines(raw.rules, DEFAULT_RULES),
    ownAgents: lines(raw.ownAgents, OWN_AGENTS),
    whipMode: raw.whipMode === "manual" ? "manual" : "auto",
    maxWhips: typeof max === "number" && Number.isInteger(max) && max >= 1 && max <= MAX_WHIPS ? max : 3,
    walking: raw.walking !== false,
    sound: raw.sound !== false,
  };
}

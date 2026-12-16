import { asObject, asString } from "./json.ts";
import { CLIENTS, type Client, type Source } from "./types.ts";

export interface LimitWindow {
  readonly label: string;
  readonly remaining: number;
  readonly resetsAt: number | null;
}

export interface Reading {
  readonly remaining: number;
  readonly at: number;
  readonly windows: readonly LimitWindow[];
}

export interface Limit extends Reading {
  readonly typed: boolean;
}

export type Readings = Readonly<Partial<Record<Client, Reading>>>;
export type Limits = Readonly<Record<Client, Limit | null>>;

export const SHARED_WINDOWS: readonly string[] = ["session", "week", "month"];
const DAY_MS = 24 * 60 * 60 * 1000;
const SECONDS_BELOW = 1e12;
const WEEK_MINUTES = 7 * 24 * 60;
const CLAUDE_LINE = /^Current (session|week)(?: \(([^)]+)\))?: (\d+(?:\.\d+)?)% used(?:.*?resets ([^(\n]+))?/gmu;
const CLAUDE_TIME = /^(?:([A-Z][a-z]{2}) (\d+), )?(\d+)(?::(\d+))?(am|pm)/u;

export function clientOf(source: Source): Client {
  return CLIENTS.find((client) => source.startsWith(client)) ?? "claude";
}

export function percent(value: unknown): number | null {
  return typeof value === "number" && value >= 0 && value <= 100 ? Math.round(value) : null;
}

export function remainingOf(limits: Limits, client: Client): number | null {
  return limits[client]?.remaining ?? null;
}

export function typedReading(remaining: number, at: number): Reading {
  return { remaining, at, windows: [] };
}

function readingFrom(windows: readonly LimitWindow[], at: number): Reading | null {
  const shared = windows.filter(({ label }) => SHARED_WINDOWS.includes(label));
  return shared.length === 0 ? null : { remaining: Math.min(...shared.map(({ remaining }) => remaining)), at, windows };
}

function refreshed(reading: Reading, now: number): Reading {
  const windows = reading.windows.map((window) =>
    window.resetsAt !== null && window.resetsAt <= now ? { ...window, remaining: 100, resetsAt: null } : window,
  );
  return readingFrom(windows, reading.at) ?? reading;
}

export function currentLimits(read: Readings, typed: Readings, now: number): Limits {
  const entries = CLIENTS.map((client) => {
    const own = read[client];
    const given = typed[client];
    if (own !== undefined) {
      return [client, { ...refreshed(own, now), typed: false }];
    }
    return [client, given !== undefined && now - given.at < DAY_MS ? { ...given, typed: true } : null];
  });
  return Object.fromEntries(entries) as Limits;
}

function claudeTime(value: string, now: number): number | null {
  const [, month, day, hour, minute, half] = CLAUDE_TIME.exec(value.trim()) ?? [];
  if (hour === undefined) {
    return null;
  }
  const today = new Date(now);
  const base = month === undefined ? today : new Date(`${month} ${day} ${today.getFullYear()}`);
  base.setHours((Number(hour) % 12) + (half === "pm" ? 12 : 0), Number(minute ?? 0), 0, 0);
  if (month === undefined && base.getTime() <= now) {
    base.setDate(base.getDate() + 1);
  }
  if (month !== undefined && base.getTime() < now - DAY_MS) {
    base.setFullYear(base.getFullYear() + 1);
  }
  return Number.isNaN(base.getTime()) ? null : base.getTime();
}

export function claudeReading(output: string, now: number): Reading | null {
  const windows = Array.from(output.matchAll(CLAUDE_LINE), ([, period = "", scope, used, resets]) => ({
    label: scope === undefined || scope === "all models" ? period : scope,
    remaining: Math.max(0, Math.round(100 - Number(used))),
    resetsAt: resets === undefined ? null : claudeTime(resets, now),
  }));
  return readingFrom(windows, now);
}

function timeOf(value: unknown): number | null {
  if (typeof value === "number") {
    return value < SECONDS_BELOW ? value * 1000 : value;
  }
  const parsed = Date.parse(asString(value));
  return Number.isNaN(parsed) ? null : parsed;
}

export function codexReading(result: unknown, now: number): Reading | null {
  const { primary, secondary } = asObject(asObject(result).rateLimits);
  const windows = [primary, secondary].map(asObject).flatMap((window) => {
    const used = percent(window.usedPercent);
    const label = Number(window.windowDurationMins) >= WEEK_MINUTES ? "week" : "session";
    return used === null ? [] : [{ label, remaining: 100 - used, resetsAt: timeOf(window.resetsAt) }];
  });
  return readingFrom(windows, now);
}

export function grokReading(result: unknown, now: number): Reading | null {
  const config = asObject(asObject(result).config);
  const period = asObject(config.currentPeriod);
  const used = percent(config.creditUsagePercent ?? 0);
  if (used === null || asString(period.type) === "") {
    return null;
  }
  const label = asString(period.type).endsWith("WEEKLY") ? "week" : "month";
  return readingFrom([{ label, remaining: 100 - used, resetsAt: timeOf(period.end) }], now);
}

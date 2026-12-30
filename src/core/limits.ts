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

const UNDATED_FOR_MS = 10 * 60_000;
export const LIMITS_EVERY_MS = 5 * 60_000;
/** Three refreshes in a row may fail before the router stops trusting the last reading. */
export const READING_FOR_MS = 4 * LIMITS_EVERY_MS;

export function retainReadings(previous: Readings, found: readonly (readonly [Client, Reading | null])[]): Readings {
  const next: Partial<Record<Client, Reading>> = {};
  for (const [client, reading] of found) {
    const value = reading ?? previous[client];
    if (value !== undefined) {
      next[client] = value;
    }
  }
  return next;
}

function validReading(reading: Reading, now: number): Reading | null {
  const fallback = reading.at + UNDATED_FOR_MS;
  if (reading.windows.length === 0) {
    return now < fallback ? reading : null;
  }
  return readingFrom(reading.windows.filter(({ resetsAt }) => now < (resetsAt ?? fallback)), reading.at);
}

/** The last readings to show with their age, without windows that have been reset, however old they are. */
export function validReadings(read: Readings, now: number): Readings {
  const entries = CLIENTS.flatMap((client) => {
    const last = read[client];
    const valid = last === undefined ? null : validReading(last, now);
    return valid === null ? [] : [[client, valid] as const];
  });
  return Object.fromEntries(entries);
}

/** The limits the router goes by, where a reading older than READING_FOR_MS does not count. */
export function currentLimits(read: Readings, typed: Readings, now: number): Limits {
  const entries = CLIENTS.map((client) => {
    const last = read[client];
    const own = last === undefined || now - last.at >= READING_FOR_MS ? null : validReading(last, now);
    const given = typed[client];
    if (own !== null) {
      return [client, { ...own, typed: false }];
    }
    return [client, given !== undefined && now - given.at < DAY_MS ? { ...given, typed: true } : null];
  });
  return Object.fromEntries(entries) as Limits;
}

/** The limits at a later time, where only a window with a known reset ends. */
export function limitsAfter(limits: Limits, at: number): Limits {
  const entries = CLIENTS.map((client) => {
    const limit = limits[client];
    if (limit === null || limit.windows.length === 0) {
      return [client, limit];
    }
    const left = readingFrom(limit.windows.filter(({ resetsAt }) => resetsAt === null || resetsAt > at), limit.at);
    return [client, left === null ? null : { ...left, typed: limit.typed }];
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

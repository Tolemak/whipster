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

/** An open session that stopped because its usage limit ran out. */
export interface LimitWait {
  readonly since: number;
  readonly until: number | null;
  /** A reading taken after the stop showed a used-up window. */
  readonly isRead: boolean;
  readonly isBack: boolean;
  readonly isRestored?: boolean;
}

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

export function currentLimits(read: Readings, typed: Readings, now: number): Limits {
  const entries = CLIENTS.map((client) => {
    const last = read[client];
    const own = last === undefined ? null : validReading(last, now);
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

export function waitFrom(since: number): LimitWait {
  return { since, until: null, isRead: false, isBack: false };
}

export function parseWait(value: unknown): LimitWait | undefined {
  const { since, until, isRead, isBack } = asObject(value);
  return typeof since === "number" && (until === null || typeof until === "number")
    ? { since, until, isRead: isRead === true, isBack: isBack === true, isRestored: true }
    : undefined;
}

/** Takes the raw last reading, because a window dropped from the current limits would look like a limit that is back. */
export function updateWait(wait: LimitWait, reading: Reading | undefined, now: number): LimitWait {
  if (wait.isBack) {
    return wait;
  }
  if (wait.until !== null && now >= wait.until) {
    return { ...wait, isBack: true };
  }
  if (reading === undefined || reading.at < wait.since) {
    return wait;
  }
  const spent = reading.windows.filter(({ label, remaining }) => SHARED_WINDOWS.includes(label) && remaining === 0);
  if (spent.length === 0) {
    return wait.isRead ? { ...wait, isBack: true } : wait;
  }
  const resets = spent.flatMap(({ resetsAt }) => (resetsAt === null ? [] : [resetsAt]));
  const until = resets.length === spent.length ? Math.max(...resets) : null;
  const isBack = until !== null && now >= until;
  return wait.isRead && until === wait.until && !isBack ? wait : { ...wait, until, isRead: true, isBack };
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

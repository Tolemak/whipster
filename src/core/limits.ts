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

export type SpentWindow = Pick<LimitWindow, "label" | "resetsAt">;

/** An open session that stopped because its usage limit ran out. */
export interface LimitWait {
  readonly since: number;
  readonly until: number | null;
  /** The windows that readings taken after the stop showed as used up and none has shown as renewed. */
  readonly spent: readonly SpentWindow[];
  readonly isBack: boolean;
  /** The notice that the limit is back was given and stored. */
  readonly isTold: boolean;
  readonly isRestored?: boolean;
}

export const SHARED_WINDOWS: readonly string[] = ["session", "week", "month"];
const CLAUDE_WINDOWS: readonly string[] = ["session", "week"];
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

export const LIMITS_EVERY_MS = 5 * 60_000;
/** Three refreshes in a row may fail before the router stops trusting the last reading. */
export const READING_FOR_MS = 4 * LIMITS_EVERY_MS;
/** How far in the future a reading may be. One from later was made before the clock went back, so its age is unknown. */
export const CLOCK_DRIFT_MS = 60_000;

const isRecent = ({ at }: Reading, forMs: number, now: number): boolean => now - at < forMs && at - now <= CLOCK_DRIFT_MS;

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

/** A reading without the windows that have been reset by then. A window without a known reset stays. */
function validReading(reading: Reading, now: number): Reading | null {
  if (reading.windows.length === 0) {
    return reading;
  }
  return readingFrom(reading.windows.filter(({ resetsAt }) => resetsAt === null || now < resetsAt), reading.at);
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

/** The limits the router goes by, where a reading older than READING_FOR_MS or from the future does not count. */
export function currentLimits(read: Readings, typed: Readings, now: number): Limits {
  const entries = CLIENTS.map((client) => {
    const last = read[client];
    const own = last !== undefined && isRecent(last, READING_FOR_MS, now) ? validReading(last, now) : null;
    const given = typed[client];
    if (own !== null) {
      return [client, { ...own, typed: false }];
    }
    return [client, given !== undefined && isRecent(given, DAY_MS, now) ? { ...given, typed: true } : null];
  });
  return Object.fromEntries(entries) as Limits;
}

/** The limits at a later time, where only a window with a known reset ends. */
export function limitsAfter(limits: Limits, at: number): Limits {
  const entries = CLIENTS.map((client) => {
    const limit = limits[client];
    const left = limit === null ? null : validReading(limit, at);
    return [client, limit === null || left === null ? null : { ...left, typed: limit.typed }];
  });
  return Object.fromEntries(entries) as Limits;
}

export function waitFrom(since: number): LimitWait {
  return { since, until: null, spent: [], isBack: false, isTold: false };
}

function isSpentWindow(value: unknown): value is SpentWindow {
  const { label, resetsAt } = asObject(value);
  return typeof label === "string" && (resetsAt === null || typeof resetsAt === "number");
}

/** A wait saved without its windows does not say which ran out, so both windows of Claude Code have to be renewed. */
export function parseWait(value: unknown): LimitWait | undefined {
  const { since, until, spent, isRead, isBack, isTold } = asObject(value);
  if (typeof since !== "number" || (until !== null && typeof until !== "number")) {
    return undefined;
  }
  const windows: unknown = spent ?? (isRead === true ? CLAUDE_WINDOWS.map((label) => ({ label, resetsAt: until })) : []);
  return Array.isArray(windows) && windows.every(isSpentWindow)
    ? { since, until, spent: windows, isBack: isBack === true, isTold: isBack === true && isTold !== false, isRestored: true }
    : undefined;
}

/** A window that a reading leaves out stays used up. A reset time counts only while it is later than the reading that shows no quota. */
function spentAfter(known: readonly SpentWindow[], { windows, at }: Reading): readonly SpentWindow[] {
  const unseen = known.filter(({ label }) => !windows.some((window) => window.label === label));
  const spent = windows.filter(({ label, remaining }) => SHARED_WINDOWS.includes(label) && remaining === 0);
  return [
    ...unseen,
    ...spent.map(({ label, resetsAt }) => {
      const before = known.find((window) => window.label === label)?.resetsAt;
      return { label, resetsAt: [resetsAt, before].find((time) => typeof time === "number" && time > at) ?? null };
    }),
  ];
}

/** A used-up window of one model counts too, because it may be the one that stopped the session. */
function isAllAvailable({ windows }: Reading): boolean {
  return CLAUDE_WINDOWS.every((label) => windows.some((window) => window.label === label)) && windows.every(({ remaining }) => remaining > 0);
}

function isSameSpent(a: readonly SpentWindow[], b: readonly SpentWindow[]): boolean {
  return a.length === b.length && a.every(({ label, resetsAt }, index) => label === b[index]?.label && resetsAt === b[index].resetsAt);
}

/** Takes the raw last reading, because a window dropped from the current limits would look like a limit that is back. */
export function updateWait(wait: LimitWait, reading: Reading | undefined, now: number): LimitWait {
  if (wait.isBack) {
    return wait;
  }
  const fresh = reading === undefined || reading.at < wait.since ? null : reading;
  const spent = fresh === null ? wait.spent : spentAfter(wait.spent, fresh);
  if (spent.length === 0) {
    return wait.spent.length > 0 || (fresh !== null && isAllAvailable(fresh)) ? { ...wait, isBack: true } : wait;
  }
  const resets = spent.flatMap(({ resetsAt }) => (resetsAt === null ? [] : [resetsAt]));
  const until = resets.length === spent.length ? Math.max(...resets) : null;
  const isBack = until !== null && now >= until;
  return isSameSpent(spent, wait.spent) && !isBack ? wait : { ...wait, until, spent, isBack };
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

import { asArray, asObject, asString } from "./json.ts";
import { oneOf } from "./history.ts";
import { clientOf, percent, remainingOf, SHARED_WINDOWS, typedReading, type Limits, type LimitWindow, type Readings } from "./limits.ts";
import { CLIENTS, SOURCES, type Client, type Source } from "./types.ts";

export const DEFAULT_POOL = "any";
export const PRESETS = [DEFAULT_POOL, "code", "tests", "review", "research", "docs"] as const;
export type Preset = (typeof PRESETS)[number];
export const DIFFICULTIES = ["light", "standard", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export const EFFORTS = ["low", "medium", "high", "xhigh"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface Choice {
  readonly model: string;
  readonly effort: Effort | null;
}

export type Tiers = Readonly<Partial<Record<Difficulty, Choice>>>;
export type Models = Readonly<Partial<Record<Source, Tiers>>>;

export const PICKS = ["smart", "limit", "order"] as const;
export type Pick = (typeof PICKS)[number];

export const DECIDERS = ["lead", "user", ...SOURCES] as const;
export type Decider = (typeof DECIDERS)[number];

export interface Pool {
  readonly id: string;
  readonly name: string;
  readonly providers: readonly Source[];
  readonly pick: Pick;
  readonly decider: Decider;
  readonly ask: boolean;
  readonly background: boolean;
  readonly shared: boolean;
  readonly delegate: boolean;
  readonly models: Models;
}

export interface Flow {
  readonly id: string;
  readonly name: string;
  readonly main: Source;
  readonly pools: readonly Pool[];
}

export interface Routing {
  readonly flows: readonly Flow[];
  readonly active: string | null;
  readonly paused: readonly Client[];
  readonly reserve: number;
  readonly weekReserve: Readonly<Partial<Record<Client, number>>>;
  readonly expiringHours: number;
  readonly typed: Readings;
}

const NAME_LIMIT = 40;
const RESERVE = 10;
const UNKNOWN_LEFT = 50;
export const EXPIRING_LEFT = 30;
const EXPIRING_BONUS = 100;
const HOUR_MS = 60 * 60 * 1000;
const MODEL = /^[\w.:/[\]-]{1,80}$/u;
const DEFAULT_EFFORT: Readonly<Record<Difficulty, Effort>> = { light: "low", standard: "medium", hard: "high" };

export function choiceOf(value: unknown): Choice | null {
  const raw = asObject(value);
  const model = asString(raw.model).trim();
  const choice = { model: MODEL.test(model) ? model : "", effort: pickKnown(EFFORTS, [raw.effort])[0] ?? null };
  return choice.model === "" && choice.effort === null ? null : choice;
}

function parseModels(value: unknown, providers: readonly Source[]): Models {
  const raw = asObject(value);
  return Object.fromEntries(
    providers.flatMap((source) => {
      const levels = asObject(raw[source]);
      const tiers = DIFFICULTIES.flatMap((level) => {
        const choice = choiceOf(levels[level]);
        return choice === null ? [] : [[level, choice] as const];
      });
      return tiers.length === 0 ? [] : [[source, Object.fromEntries(tiers)] as const];
    }),
  );
}

export function pickChoice(pool: Pool, source: Source, difficulty: Difficulty | null): Choice {
  const tier = pool.models[source]?.[difficulty ?? "standard"];
  return { model: tier?.model ?? "", effort: tier?.effort ?? (difficulty === null ? null : DEFAULT_EFFORT[difficulty]) };
}

export function describeTiers(pool: Pool, source: Source): string {
  const tiers = pool.models[source] ?? {};
  return DIFFICULTIES.flatMap((level) => {
    const choice = tiers[level];
    return choice === undefined ? [] : [`${[choice.model, choice.effort].filter(Boolean).join(" ")} when ${level}`];
  }).join(", ");
}

function pickKnown<T extends string>(all: readonly T[], value: unknown): readonly T[] {
  const seen = new Set(asArray(value));
  return [...seen].filter((item): item is T => (all as readonly unknown[]).includes(item));
}

function cleanName(name: string): string {
  return name.replace(/\s+/gu, " ").trim().slice(0, NAME_LIMIT);
}

export function isNamed(pool: Pool, name: string): boolean {
  return pool.name.toLowerCase() === name.trim().toLowerCase();
}

function poolsFromBlocks(raw: Readonly<Record<string, unknown>>, order: unknown): readonly unknown[] {
  const clients = pickKnown(CLIENTS, order);
  const rank = (source: unknown) => clients.findIndex((client) => asString(source).startsWith(client));
  const blocks = asArray(raw.blocks)
    .map(asObject)
    .filter(({ source }) => source !== raw.main)
    .toSorted((a, b) => rank(a.source) - rank(b.source));
  const free = new Set(
    asArray(raw.links)
      .map(asObject)
      .filter(({ from, ask }) => from === raw.main && ask === false)
      .map(({ to }) => to),
  );
  return PRESETS.map((ability) => {
    const providers = blocks.filter(({ abilities }) => asArray(abilities).includes(ability)).map(({ source }) => source);
    return { id: ability, name: ability, providers, ask: !providers.every((source) => free.has(source)) };
  }).filter(({ providers }) => providers.length > 0);
}

function parseFlow(value: unknown, order: unknown): Flow | null {
  const raw = asObject(value);
  const id = asString(raw.id) || cleanName(asString(raw.name));
  if (id === "") {
    return null;
  }
  const pools = Array.isArray(raw.pools) ? raw.pools : poolsFromBlocks(raw, order);
  return {
    id,
    name: cleanName(asString(raw.name)) || "Flow",
    main: pickKnown(SOURCES, [raw.main])[0] ?? "claude-desktop",
    pools: pools
      .map(asObject)
      .map((pool): Pool => {
        const providers = pickKnown(SOURCES, pool.providers);
        return {
          id: asString(pool.id) || cleanName(asString(pool.name)),
          name: cleanName(asString(pool.name)),
          providers,
          pick: oneOf(PICKS, pool.pick) ?? "smart",
          decider: oneOf(DECIDERS, pool.decider) ?? "lead",
          ask: pool.ask !== false,
          background: pool.background === true,
          shared: pool.shared === true,
          delegate: pool.delegate === true,
          models: parseModels(pool.models, providers),
        };
      })
      .filter((pool) => pool.id !== "" && pool.name !== "")
      .filter((pool, index, all) => all.findIndex((other) => other.id === pool.id || isNamed(other, pool.name)) === index),
  };
}

export function parseRouting(value: unknown): Routing {
  const raw = asObject(value);
  const flows = asArray(raw.flows)
    .map((flow) => parseFlow(flow, raw.order))
    .filter((flow) => flow !== null)
    .filter((flow, index, all) => all.findIndex(({ id }) => id === flow.id) === index);
  const typed = asObject(raw.typed);
  const weekReserve = asObject(raw.weekReserve);
  const hours = raw.expiringHours;
  return {
    flows,
    active: flows.find(({ id, name }) => id === raw.active || name === raw.active)?.id ?? null,
    paused: pickKnown(CLIENTS, raw.paused),
    reserve: percent(raw.reserve) ?? RESERVE,
    weekReserve: Object.fromEntries(
      CLIENTS.flatMap((client) => {
        const kept = percent(weekReserve[client]);
        return kept === null ? [] : [[client, kept]];
      }),
    ),
    expiringHours: typeof hours === "number" && Number.isFinite(hours) && hours > 0 ? hours : 0,
    typed: Object.fromEntries(
      CLIENTS.flatMap((client) => {
        const { remaining, at } = asObject(typed[client]);
        const left = percent(remaining);
        return left === null || typeof at !== "number" ? [] : [[client, typedReading(left, at)]];
      }),
    ),
  };
}

const SUGGESTED: readonly { name: Preset; clients: readonly Client[]; ask: boolean }[] = [
  { name: DEFAULT_POOL, clients: ["codex", "grok", "claude", "opencode"], ask: false },
  { name: "code", clients: ["codex", "claude", "opencode", "grok"], ask: true },
  { name: "tests", clients: ["codex", "grok", "opencode", "claude"], ask: true },
  { name: "review", clients: ["codex", "grok", "claude", "opencode"], ask: false },
  { name: "research", clients: ["grok", "codex", "opencode", "claude"], ask: false },
];

export function suggestFlow(connected: Readonly<Record<Client, boolean>>, seen: readonly Source[], name: string): Flow | null {
  const lead = CLIENTS.find((client) => connected[client]);
  if (lead === undefined) {
    return null;
  }
  const main = seen.find((source) => clientOf(source) === lead) ?? SOURCES.find((source) => clientOf(source) === lead && source !== "claude-cli");
  const worker = (client: Client): readonly Source[] => {
    const source = client === "claude" ? "claude-cli" : client;
    return connected[client] && source !== main ? [source] : [];
  };
  const pools = SUGGESTED.map(({ name: kind, clients, ask }): Pool => {
    const helpers = clients.filter((client) => client !== lead).flatMap(worker);
    const providers = helpers.length > 0 ? helpers : worker(lead);
    return { id: kind, name: kind, providers, pick: "smart", ask, background: true, shared: false, delegate: false, decider: "lead", models: {} };
  }).filter(({ providers }) => providers.length > 0);
  return main === undefined || pools.length === 0 ? null : { id: "suggested", name, main, pools };
}

export type Trust = (source: Source) => number;

export function routesOf(flow: Flow): readonly Pool[] {
  if (flow.pools.some((pool) => isNamed(pool, DEFAULT_POOL))) {
    return flow.pools;
  }
  const providers = Array.from(new Set(flow.pools.filter(({ background }) => background).flatMap(({ providers: own }) => own)));
  const route: Pool = { id: DEFAULT_POOL, name: DEFAULT_POOL, providers, pick: "smart", decider: "lead", ask: false, background: true, shared: false, delegate: false, models: {} };
  return providers.length === 0 ? flow.pools : [...flow.pools, route];
}

export function routeFor(flow: Flow, kind: string): Pool | undefined {
  const routes = routesOf(flow);
  return routes.find((pool) => isNamed(pool, kind)) ?? routes.find((pool) => isNamed(pool, DEFAULT_POOL));
}

export function activeFlow(routing: Routing): Flow | null {
  return routing.flows.find(({ id }) => id === routing.active) ?? null;
}

export function poolOf(routing: Routing, task: { readonly flow: string; readonly pool: string }): Pool | undefined {
  const flow = activeFlow(routing) === null ? undefined : routing.flows.find(({ id }) => id === task.flow);
  return flow === undefined ? undefined : routesOf(flow).find(({ id }) => id === task.pool);
}

export function isForUser(routing: Routing, task: { readonly flow: string; readonly pool: string }): boolean {
  return (poolOf(routing, task)?.decider ?? "user") === "user";
}

function isLong(client: Client, { label }: LimitWindow): boolean {
  return label === "week" || (client === "grok" && label === "month");
}

function longWindow(client: Client, limits: Limits): LimitWindow | undefined {
  const long = limits[client]?.windows.filter((window) => isLong(client, window)) ?? [];
  return long.toSorted((a, b) => a.remaining - b.remaining)[0];
}

export function isUsable(source: Source, routing: Routing, limits: Limits): boolean {
  const client = clientOf(source);
  const left = remainingOf(limits, client);
  const long = routing.weekReserve[client] === undefined ? undefined : longWindow(client, limits);
  const windows = limits[client]?.windows.filter(({ label }) => SHARED_WINDOWS.includes(label)) ?? [];
  const isEnough =
    long === undefined
      ? left === null || left > routing.reserve
      : windows.every((window) => window.remaining > (isLong(client, window) ? 0 : routing.reserve));
  return !routing.paused.includes(client) && isEnough;
}

export function isReserved(source: Source, routing: Routing, limits: Limits): boolean {
  const client = clientOf(source);
  const long = longWindow(client, limits);
  return long !== undefined && long.remaining <= (routing.weekReserve[client] ?? -1);
}

export function reservedLast(order: readonly Source[], routing: Routing, limits: Limits): readonly Source[] {
  return order.toSorted((a, b) => Number(isReserved(a, routing, limits)) - Number(isReserved(b, routing, limits)));
}

/** Whether the weekly limit of an agent would soon be lost, or from when it would. */
export type Expiry = { readonly kind: "unknown" | "low" | "open" } | { readonly kind: "early"; readonly at: number };

export function expiryOf(source: Source, routing: Routing, limits: Limits, now: number): Expiry {
  const long = longWindow(clientOf(source), limits);
  if (long === undefined || long.resetsAt === null || long.resetsAt <= now) {
    return { kind: "unknown" };
  }
  const at = long.resetsAt - routing.expiringHours * HOUR_MS;
  if (now < at) {
    return { kind: "early", at };
  }
  return { kind: long.remaining >= EXPIRING_LEFT && !isReserved(source, routing, limits) ? "open" : "low" };
}

export function isExpiring(pool: Pool, source: Source, routing: Routing, limits: Limits, now: number): boolean {
  return pool.pick === "smart" && expiryOf(source, routing, limits, now).kind === "open";
}

export function ranked(pool: Pool, limits: Limits, trust: Trust, expiring: (source: Source) => boolean = () => false): readonly Source[] {
  if (pool.pick === "order") {
    return pool.providers;
  }
  const left = (source: Source) => remainingOf(limits, clientOf(source));
  const score = (source: Source) =>
    pool.pick === "limit" ? (left(source) ?? -1) : ((left(source) ?? UNKNOWN_LEFT) + (expiring(source) ? EXPIRING_BONUS : 0)) * trust(source);
  return pool.providers.toSorted((a, b) => score(b) - score(a));
}

export function preferred(pool: Pool, routing: Routing, limits: Limits, trust: Trust, now: number): readonly Source[] {
  const order = ranked(pool, limits, trust, (source) => isExpiring(pool, source, routing, limits, now));
  return reservedLast(order, routing, limits);
}

export function recipients(pool: Pool, from: Source, routing: Routing, limits: Limits, trust: Trust, now: number): readonly Source[] {
  return preferred(pool, routing, limits, trust, now).filter((source) => source !== from && isUsable(source, routing, limits));
}

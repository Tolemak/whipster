import { asArray, asObject, asString } from "./json.ts";
import { clientOf, percent, remainingOf, typedReading, type Limits, type Readings } from "./limits.ts";
import { CLIENTS, SOURCES, type Client, type Source } from "./types.ts";

export const PRESETS = ["code", "tests", "review", "research", "docs"] as const;
export type Preset = (typeof PRESETS)[number];

export interface Pool {
  readonly id: string;
  readonly name: string;
  readonly providers: readonly Source[];
  readonly pick: "order" | "limit";
  readonly ask: boolean;
  readonly background: boolean;
  readonly shared: boolean;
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
  readonly typed: Readings;
}

const NAME_LIMIT = 40;
const RESERVE = 10;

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
      .map((pool): Pool => ({
        id: asString(pool.id) || cleanName(asString(pool.name)),
        name: cleanName(asString(pool.name)),
        providers: pickKnown(SOURCES, pool.providers),
        pick: pool.pick === "limit" ? "limit" : "order",
        ask: pool.ask !== false,
        background: pool.background === true,
        shared: pool.shared === true,
      }))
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
  return {
    flows,
    active: flows.find(({ id, name }) => id === raw.active || name === raw.active)?.id ?? null,
    paused: pickKnown(CLIENTS, raw.paused),
    reserve: percent(raw.reserve) ?? RESERVE,
    typed: Object.fromEntries(
      CLIENTS.flatMap((client) => {
        const { remaining, at } = asObject(typed[client]);
        const left = percent(remaining);
        return left === null || typeof at !== "number" ? [] : [[client, typedReading(left, at)]];
      }),
    ),
  };
}

const SUGGESTED: readonly { name: Preset; clients: readonly Client[]; ask: boolean; pick: Pool["pick"] }[] = [
  { name: "code", clients: ["codex", "claude", "opencode", "grok"], ask: true, pick: "order" },
  { name: "tests", clients: ["codex", "grok", "opencode", "claude"], ask: true, pick: "limit" },
  { name: "review", clients: ["codex", "grok", "claude", "opencode"], ask: false, pick: "order" },
  { name: "research", clients: ["grok", "codex", "opencode", "claude"], ask: false, pick: "limit" },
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
  const pools = SUGGESTED.map(({ name: kind, clients, ask, pick }): Pool => {
    const helpers = clients.filter((client) => client !== lead).flatMap(worker);
    const providers = helpers.length > 0 ? helpers : worker(lead);
    return { id: kind, name: kind, providers, pick, ask, background: true, shared: false };
  }).filter(({ providers }) => providers.length > 0);
  return main === undefined || pools.length === 0 ? null : { id: "suggested", name, main, pools };
}

export function activeFlow(routing: Routing): Flow | null {
  return routing.flows.find(({ id }) => id === routing.active) ?? null;
}

export function isUsable(source: Source, routing: Routing, limits: Limits): boolean {
  const client = clientOf(source);
  const left = remainingOf(limits, client);
  return !routing.paused.includes(client) && (left === null || left > routing.reserve);
}

export function ranked(pool: Pool, limits: Limits): readonly Source[] {
  if (pool.pick === "order") {
    return pool.providers;
  }
  const left = (source: Source) => remainingOf(limits, clientOf(source)) ?? -1;
  return pool.providers.toSorted((a, b) => left(b) - left(a));
}

export function recipients(pool: Pool, from: Source, routing: Routing, limits: Limits): readonly Source[] {
  return ranked(pool, limits).filter((source) => source !== from && isUsable(source, routing, limits));
}

import { asArray, asObject, asString, type JsonObject } from "./json.ts";
import { CLIENTS, type Client } from "./types.ts";

export interface Tokens {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cacheLong: number;
}

export interface UsageEntry extends Tokens {
  readonly id: string;
  readonly client: Client;
  readonly model: string;
  readonly at: number;
}

export interface UsageRow extends Tokens {
  readonly day: string;
  readonly client: Client;
  readonly model: string;
  readonly requests: number;
  readonly cost: number | null;
}

export interface UsageReport {
  readonly rows: readonly UsageRow[];
  readonly at: number;
}

export interface Price {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export type Prices = Readonly<Record<string, Price>>;
export type LineReader = (line: string) => UsageEntry | null;

const MILLION = 1_000_000;
const LONG_CACHE_FACTOR = 2;

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function parse(line: string): JsonObject {
  try {
    return asObject(JSON.parse(line));
  } catch {
    return {};
  }
}

export function readClaudeLine(line: string): UsageEntry | null {
  if (!line.includes('"usage"')) {
    return null;
  }
  const row = parse(line);
  const message = asObject(row.message);
  const usage = asObject(message.usage);
  const at = Date.parse(asString(row.timestamp));
  const model = asString(message.model);
  if (row.type !== "assistant" || Number.isNaN(at) || model === "" || model.startsWith("<")) {
    return null;
  }
  const written = count(usage.cache_creation_input_tokens);
  const cacheLong = Math.min(written, count(asObject(usage.cache_creation).ephemeral_1h_input_tokens));
  return {
    id: `${asString(message.id)}:${asString(row.requestId)}`,
    client: "claude",
    model,
    at,
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite: written - cacheLong,
    cacheLong,
  };
}

export function codexLineReader(file: string): LineReader {
  let model = "codex";
  let seen = { input: 0, cached: 0, output: 0 };
  return (line) => {
    if (!line.includes('"turn_context"') && !line.includes('"token_count"')) {
      return null;
    }
    const row = parse(line);
    const payload = asObject(row.payload);
    if (row.type === "turn_context") {
      model = asString(payload.model) || model;
      return null;
    }
    const total = asObject(asObject(payload.info).total_token_usage);
    const now = {
      input: count(total.input_tokens),
      cached: count(total.cached_input_tokens),
      output: count(total.output_tokens),
    };
    const at = Date.parse(asString(row.timestamp));
    if (payload.type !== "token_count" || Number.isNaN(at) || now.input + now.output === 0) {
      return null;
    }
    const base = now.input < seen.input || now.output < seen.output ? { input: 0, cached: 0, output: 0 } : seen;
    const cacheRead = Math.max(0, now.cached - base.cached);
    const entry = {
      id: `${file}:${now.input}:${now.output}`,
      client: "codex" as const,
      model,
      at,
      input: Math.max(0, now.input - base.input - cacheRead),
      output: now.output - base.output,
      cacheRead,
      cacheWrite: 0,
      cacheLong: 0,
    };
    seen = now;
    return entry.input + entry.output + entry.cacheRead === 0 ? null : entry;
  };
}

export function parsePrices(catalog: unknown): Prices {
  const providers = asObject(catalog);
  const models = ["anthropic", "openai"].flatMap((name) => Object.entries(asObject(asObject(providers[name]).models)));
  return Object.fromEntries(
    models.map(([id, model]) => {
      const cost = asObject(asObject(model).cost);
      const input = count(cost.input);
      return [
        id,
        {
          input,
          output: count(cost.output),
          cacheRead: count(cost.cache_read ?? input),
          cacheWrite: count(cost.cache_write ?? input),
        },
      ];
    }),
  );
}

export function costOf(tokens: Tokens, model: string, prices: Prices): number | null {
  const price = prices[model] ?? prices[model.replace(/(?:\[\w+\]|-\d{8})$/u, "")];
  if (price === undefined) {
    return null;
  }
  const total =
    tokens.input * price.input +
    tokens.output * price.output +
    tokens.cacheRead * price.cacheRead +
    tokens.cacheWrite * price.cacheWrite +
    tokens.cacheLong * price.input * LONG_CACHE_FACTOR;
  return total / MILLION;
}

export function dayOf(at: number): string {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

export function summarize(entries: Iterable<UsageEntry>, prices: Prices, since: number): readonly UsageRow[] {
  const unique = new Map<string, UsageEntry>();
  for (const entry of entries) {
    const known = unique.get(entry.id);
    if (entry.at >= since && (known === undefined || entry.output >= known.output)) {
      unique.set(entry.id, entry);
    }
  }
  const rows = new Map<string, UsageRow>();
  for (const { at, client, model, input, output, cacheRead, cacheWrite, cacheLong } of unique.values()) {
    const day = dayOf(at);
    const key = `${day}|${client}|${model}`;
    const row = rows.get(key) ?? { day, client, model, requests: 0, cost: null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheLong: 0 };
    rows.set(key, {
      ...row,
      requests: row.requests + 1,
      input: row.input + input,
      output: row.output + output,
      cacheRead: row.cacheRead + cacheRead,
      cacheWrite: row.cacheWrite + cacheWrite,
      cacheLong: row.cacheLong + cacheLong,
    });
  }
  return Array.from(rows.values(), (row) => ({ ...row, cost: costOf(row, row.model, prices) }));
}

export function parseRows(value: unknown): readonly UsageRow[] {
  return asArray(value)
    .map(asObject)
    .flatMap((raw) => {
      const client = CLIENTS.find((name) => name === raw.client);
      const day = asString(raw.day);
      if (client === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(day)) {
        return [];
      }
      return [
        {
          day,
          client,
          model: asString(raw.model),
          requests: count(raw.requests),
          cost: typeof raw.cost === "number" ? raw.cost : null,
          input: count(raw.input),
          output: count(raw.output),
          cacheRead: count(raw.cacheRead),
          cacheWrite: count(raw.cacheWrite),
          cacheLong: count(raw.cacheLong),
        },
      ];
    });
}

export function mergeRows(saved: readonly UsageRow[], fresh: readonly UsageRow[]): readonly UsageRow[] {
  const merged = new Map<string, UsageRow>();
  for (const row of [...saved, ...fresh]) {
    const key = `${row.day}|${row.client}|${row.model}`;
    const known = merged.get(key);
    if (known === undefined || row.requests >= known.requests) {
      merged.set(key, row.cost === null && known !== undefined ? { ...row, cost: known.cost } : row);
    }
  }
  return [...merged.values()];
}

export interface Totals {
  readonly cost: number;
  readonly requests: number;
  readonly tokens: number;
  readonly cacheHit: number;
}

export function totalsOf(rows: readonly UsageRow[]): Totals {
  const sum = (pick: (row: UsageRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const cached = sum(({ cacheRead }) => cacheRead);
  const prompt = cached + sum(({ input, cacheWrite, cacheLong }) => input + cacheWrite + cacheLong);
  return {
    cost: sum(({ cost }) => cost ?? 0),
    requests: sum(({ requests }) => requests),
    tokens: prompt + sum(({ output }) => output),
    cacheHit: prompt === 0 ? 0 : cached / prompt,
  };
}

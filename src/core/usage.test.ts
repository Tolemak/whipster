import { describe, expect, it } from "vitest";
import {
  codexLineReader,
  costOf,
  dayOf,
  foreignRows,
  mergeRows,
  parseLedger,
  parsePrices,
  parseRows,
  readClaudeLine,
  recordUsage,
  reportOf,
  summarize,
  totalsOf,
  type UsageEntry,
} from "./usage.ts";

const AT = "2026-12-16T12:00:00Z";
const claude = (id: string, output: number, extra: object = {}, timestamp = AT) =>
  JSON.stringify({
    type: "assistant",
    timestamp,
    requestId: "r",
    message: {
      id,
      model: "claude-x-20260101",
      usage: {
        input_tokens: 10,
        output_tokens: output,
        cache_read_input_tokens: 900,
        cache_creation_input_tokens: 90,
        cache_creation: { ephemeral_1h_input_tokens: 40 },
      },
      ...extra,
    },
  });
const codex = (input: number, cached: number, output: number) =>
  JSON.stringify({
    type: "event_msg",
    timestamp: AT,
    payload: { type: "token_count", info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } } },
  });
const PRICES = parsePrices({
  anthropic: { models: { "claude-x": { cost: { input: 10, output: 50, cache_read: 1, cache_write: 12.5 } } } },
  openai: { models: { "gpt-y": { cost: { input: 2, output: 8 } } } },
  other: { models: { z: {} } },
});

describe("reading logs", () => {
  it("takes the tokens of a Claude answer and skips the rest", () => {
    expect(readClaudeLine(claude("m", 5))).toMatchObject({ client: "claude", input: 10, output: 5, cacheRead: 900, cacheWrite: 50, cacheLong: 40 });
    expect(readClaudeLine("plain")).toBeNull();
    expect(readClaudeLine('{"usage"')).toBeNull();
    expect(readClaudeLine(claude("m", 5, { model: "<synthetic>" }))).toBeNull();
    expect(readClaudeLine(claude("m", 5, {}, "never"))).toBeNull();
  });

  it("turns the running totals of Codex into single requests", () => {
    const read = codexLineReader("f");
    expect(read('{"type":"session_meta"}')).toBeNull();
    expect(read('{"type":"turn_context","payload":{"model":"gpt-y"}}')).toBeNull();
    expect(read(codex(0, 0, 0))).toBeNull();
    expect(read(codex(100, 60, 5))).toMatchObject({ model: "gpt-y", input: 40, cacheRead: 60, output: 5 });
    expect(read(codex(100, 60, 5))).toBeNull();
    expect(read(codex(250, 160, 9))).toMatchObject({ input: 50, cacheRead: 100, output: 4 });
    expect(read(codex(30, 0, 1))).toMatchObject({ input: 30, output: 1 });
  });
});

describe("summarize", () => {
  it("counts a repeated answer once and adds up days, models and cost", () => {
    const lines = [claude("a", 1), claude("a", 7), claude("a", 3), claude("b", 3), claude("old", 3, {}, "2026-01-01T00:00:00Z")];
    const entries = lines.map(readClaudeLine).filter((entry) => entry !== null);
    const rows = summarize(entries, PRICES, Date.parse("2026-12-01T00:00:00Z"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ day: dayOf(Date.parse(AT)), requests: 2, output: 10, cacheRead: 1800 });
    expect(rows[0]?.cost).toBeCloseTo((20 * 10 + 10 * 50 + 1800 + 100 * 12.5 + 80 * 20) / 1e6, 9);
    expect(totalsOf(rows)).toMatchObject({ requests: 2, tokens: 2010, cacheHit: 0.9 });
    expect(totalsOf([])).toEqual({ cost: 0, requests: 0, tokens: 0, cacheHit: 0 });
  });

  it("keeps the fuller count of a day when old logs are deleted", () => {
    const row = { day: "2026-12-10", client: "claude", model: "m", requests: 9, cost: 3, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheLong: 0 } as const;
    const saved = parseRows([row, { ...row, client: "nope" }, { ...row, day: "x" }, null]);
    expect(saved).toEqual([row]);
    expect(mergeRows(saved, [{ ...row, requests: 2, cost: 1 }])).toEqual([row]);
    expect(mergeRows(saved, [{ ...row, requests: 12, cost: null }])).toEqual([{ ...row, requests: 12 }]);
    expect(mergeRows(parseRows([{ ...row, cost: null }]), [{ ...row, day: "2026-12-11" }])).toHaveLength(2);
  });

  it("leaves the cost open for a model without a price", () => {
    const tokens = { input: 1e6, output: 0, cacheRead: 1e6, cacheWrite: 0, cacheLong: 0 };
    expect(costOf(tokens, "unknown", PRICES)).toBeNull();
    expect(costOf(tokens, "gpt-y", PRICES)).toBe(4);
    const rows = summarize([{ ...tokens, id: "1", client: "codex", model: "unknown", at: 5 }], PRICES, 0);
    expect(totalsOf(rows).cost).toBe(0);
  });
});

describe("usage ledger", () => {
  const DAY = 24 * 60 * 60_000;
  const start = Date.UTC(2026, 11, 10, 12);
  const entry = (id: string, at: number, output = 10): UsageEntry => ({
    id, client: "claude", model: "m", at, input: 1, output, cacheRead: 0, cacheWrite: 0, cacheLong: 0,
  });
  const prices = { m: { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 } };
  const total = (rows: ReturnType<typeof reportOf>) => rows.reduce((sum, row) => sum + row.requests, 0);

  it("keeps requests after the session logs are deleted and counts new ones on the same day", () => {
    let ledger = recordUsage(parseLedger({}), [entry("a", start), entry("b", start + 1000)], prices, start - DAY);
    ledger = recordUsage(ledger, [], prices, start - DAY);
    ledger = recordUsage(ledger, [entry("c", start + 2000), entry("a", start, 12), entry("a", start, 5)], prices, start - DAY);
    expect(total(reportOf(ledger, prices))).toBe(3);
    expect(reportOf(ledger, prices)[0]).toMatchObject({ requests: 3, output: 32, cost: 35 });
  });

  it("folds requests that leave the window into daily totals and ignores them when read again", () => {
    let ledger = recordUsage(parseLedger({}), [entry("a", start), entry("b", start + 2 * DAY)], prices, start - DAY);
    ledger = recordUsage(ledger, [entry("a", start)], prices, start + DAY);
    expect(ledger.entries.map(({ id }) => id)).toEqual(["b"]);
    expect(ledger.rows).toMatchObject([{ day: dayOf(start), requests: 1, cost: 11 }]);
    ledger = recordUsage(ledger, [entry("x", start + 10), entry("y", start + 2 * DAY + 5)], prices, start + 1.5 * DAY);
    expect(total(reportOf(ledger, prices))).toBe(3);
    const saved = parseLedger(JSON.parse(JSON.stringify(ledger)));
    expect(saved).toEqual(ledger);
  });

  it("waits for a price list before it folds old requests into daily totals", () => {
    let ledger = recordUsage(parseLedger({}), [entry("a", start)], prices, start - DAY);
    ledger = recordUsage(ledger, [], {}, start + DAY);
    expect(ledger).toMatchObject({ entries: [{ id: "a" }], rows: [] });
    ledger = recordUsage(ledger, [], prices, start + DAY);
    expect(ledger.entries).toEqual([]);
    expect(ledger.rows).toMatchObject([{ day: dayOf(start), requests: 1, cost: 11 }]);
  });

  it("reads the old file of daily totals and keeps the larger count for those days", () => {
    const old = { rows: [{ day: dayOf(start), client: "claude", model: "m", requests: 5, cost: 1, input: 5, output: 5, cacheRead: 0, cacheWrite: 0, cacheLong: 0 }] };
    const ledger = recordUsage(parseLedger(old), [entry("a", start), { ...entry("bad", start), id: "" }], prices, start - DAY);
    expect(ledger.legacy).toHaveLength(1);
    expect(reportOf(ledger, prices)[0]?.requests).toBe(5);
    expect(parseLedger({ entries: [{ id: "a" }, { id: "b", client: "claude", at: 1 }] }).entries).toHaveLength(1);
    const unpriced = recordUsage(parseLedger({}), [entry("a", start), { ...entry("b", start), model: "n" }], {}, start - DAY);
    expect(reportOf(unpriced, {}).map(({ cost }) => cost)).toEqual([null, null]);
  });
});

describe("cc-switch usage", () => {
  const prices = { m: { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 } };
  const group = { day: "2026-12-10", app: "codex", model: "m", cacheInside: 1, requests: 2, input: 20, output: 4, cacheRead: 8, cacheWrite: 2, cost: 3 };

  it("turns grouped cc-switch rows into usage rows with fresh input and known apps only", () => {
    const rows = foreignRows(
      [group, { ...group, requests: 1, input: 5, cacheInside: 0, cacheRead: 0, cacheWrite: 0 }, { ...group, app: "grokbuild", model: "g" }, { ...group, app: "gemini" }, { ...group, day: "x" }],
      prices,
    );
    expect(rows).toEqual([
      { day: "2026-12-10", client: "codex", model: "m", requests: 3, cost: 23, input: 15, output: 8, cacheRead: 8, cacheWrite: 2, cacheLong: 0 },
      { day: "2026-12-10", client: "grok", model: "g", requests: 2, cost: 3, input: 10, output: 4, cacheRead: 8, cacheWrite: 2, cacheLong: 0 },
    ]);
    expect(foreignRows([{ ...group, model: "n", cost: 0 }], prices)[0]?.cost).toBeNull();
  });

  it("takes the fuller source for each day and model", () => {
    const own = recordUsage(parseLedger({}), [{ id: "a", client: "codex", model: "m", at: Date.parse("2026-12-10T12:00:00"), input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheLong: 0 }], prices, 0);
    const report = reportOf(own, prices, foreignRows([group], prices));
    expect(report).toHaveLength(1);
    expect(report[0]?.requests).toBe(2);
    expect(reportOf(own, prices)[0]?.requests).toBe(1);
  });
});

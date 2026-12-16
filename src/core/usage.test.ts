import { describe, expect, it } from "vitest";
import { codexLineReader, costOf, dayOf, mergeRows, parsePrices, parseRows, readClaudeLine, summarize, totalsOf } from "./usage.ts";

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

import { describe, expect, it } from "vitest";
import { claudeReading, clientOf, codexReading, currentLimits, grokReading, LIMITS_EVERY_MS, percent, READING_FOR_MS, retainReadings, typedReading, validReadings } from "./limits.ts";

const NOW = new Date(2026, 11, 16, 15, 0).getTime();
const HOUR = 3_600_000;

describe("claudeReading", () => {
  it("reads every window and its reset", () => {
    const output = [
      "You are currently using your subscription",
      "Current session: 45% used · 2h 30m of 5h · resets 5:30pm (Etc/UTC)",
      "Current week (all models): 17.4% used · day 7 of 7 · resets Dec 16, 8pm (Etc/UTC)",
      "Current week (Fable): 99% used · resets Jan 2, 12am (Etc/UTC)",
    ].join("\n");
    expect(claudeReading(output, NOW)).toEqual({
      remaining: 55,
      at: NOW,
      windows: [
        { label: "session", remaining: 55, resetsAt: new Date(2026, 11, 16, 17, 30).getTime() },
        { label: "week", remaining: 83, resetsAt: new Date(2026, 11, 16, 20, 0).getTime() },
        { label: "Fable", remaining: 1, resetsAt: new Date(2027, 0, 2, 0, 0).getTime() },
      ],
    });
  });

  it("copes with missing parts", () => {
    expect(claudeReading("No plan here", NOW)).toBeNull();
    expect(claudeReading("Current session: 3% used", NOW)?.windows[0]?.resetsAt).toBeNull();
    expect(claudeReading("Current session: 3% used · resets soon", NOW)?.windows[0]?.resetsAt).toBeNull();
    expect(claudeReading("Current session: 3% used · resets 2am", NOW)?.windows[0]?.resetsAt).toBe(new Date(2026, 11, 17, 2).getTime());
  });
});

describe("codexReading", () => {
  it("reads both windows", () => {
    const rateLimits = {
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: NOW / 1000 },
      secondary: { usedPercent: 68, windowDurationMins: 10080, resetsAt: "2026-12-20T00:00:00Z" },
    };
    expect(codexReading({ rateLimits }, NOW)).toEqual({
      remaining: 32,
      at: NOW,
      windows: [
        { label: "session", remaining: 100, resetsAt: NOW },
        { label: "week", remaining: 32, resetsAt: Date.parse("2026-12-20T00:00:00Z") },
      ],
    });
    expect(codexReading({ rateLimits: { primary: { usedPercent: 1 } } }, NOW)?.windows[0]?.resetsAt).toBeNull();
    expect(codexReading(null, NOW)).toBeNull();
  });
});

describe("grokReading", () => {
  it("reads the weekly or monthly plan and treats a missing value as unused", () => {
    const currentPeriod = { type: "USAGE_PERIOD_TYPE_WEEKLY", end: "2026-12-22T10:00:00Z" };
    expect(grokReading({ config: { creditUsagePercent: 12.4, currentPeriod } }, NOW)?.windows).toEqual([
      { label: "week", remaining: 88, resetsAt: Date.parse("2026-12-22T10:00:00Z") },
    ]);
    expect(grokReading({ config: { currentPeriod: { type: "USAGE_PERIOD_TYPE_MONTHLY" } } }, NOW)).toMatchObject({
      remaining: 100,
      windows: [{ label: "month", resetsAt: null }],
    });
    expect(grokReading({}, NOW)).toBeNull();
  });
});

describe("currentLimits", () => {
  it("prefers what was read, then what was typed within a day", () => {
    const read = {
      remaining: 0,
      at: NOW - LIMITS_EVERY_MS,
      windows: [
        { label: "session", remaining: 0, resetsAt: NOW - 1 },
        { label: "week", remaining: 40, resetsAt: NOW + HOUR },
      ],
    };
    const typed = { claude: typedReading(5, NOW), codex: typedReading(50, NOW - HOUR), grok: typedReading(50, NOW - 25 * HOUR) };
    expect(currentLimits({ claude: read }, typed, NOW)).toMatchObject({
      claude: { remaining: 40, typed: false },
      codex: { remaining: 50, typed: true },
      grok: null,
      opencode: null,
    });
  });

  it("trusts a reading through three missed refreshes, then falls back to what was typed or to unknown", () => {
    const read = { claude: { remaining: 40, at: NOW, windows: [{ label: "week", remaining: 40, resetsAt: NOW + 100 * HOUR }] } };
    const typed = { claude: typedReading(5, NOW) };
    expect(READING_FOR_MS).toBeGreaterThan(3 * LIMITS_EVERY_MS);
    expect(currentLimits(read, typed, NOW + READING_FOR_MS - 1).claude).toMatchObject({ remaining: 40, typed: false });
    expect(currentLimits(read, typed, NOW + READING_FOR_MS).claude).toMatchObject({ remaining: 5, typed: true });
    expect(currentLimits(read, {}, NOW + READING_FOR_MS).claude).toBeNull();
    expect(validReadings(read, NOW + READING_FOR_MS)).toEqual(read);
  });

  it("knows which subscription a session uses", () => {
    expect([clientOf("claude-cli"), clientOf("grok")]).toEqual(["claude", "grok"]);
    expect([percent(12.4), percent(-1), percent("5")]).toEqual([12, null, null]);
  });
});

it("keeps a reading without a reset time visible, and the router trusts it as long as any other", () => {
  const week = { label: "week", remaining: 30, resetsAt: null };
  const read = { claude: { remaining: 30, at: NOW, windows: [week, { label: "session", remaining: 60, resetsAt: NOW + 1 }] } };
  const undated = { claude: { remaining: 30, at: NOW, windows: [week] } };
  const at = (age: number) => currentLimits(read, {}, NOW + age).claude;
  expect(at(READING_FOR_MS - 1)).toEqual({ ...undated.claude, typed: false });
  expect(at(READING_FOR_MS)).toBeNull();
  expect(validReadings(read, NOW + 100 * HOUR)).toEqual(undated);
});

it("expires cached windows independently and keeps undated readings", () => {
  const read = { remaining: 0, at: NOW, windows: [
    { label: "session", remaining: 0, resetsAt: NOW + HOUR },
    { label: "week", remaining: 20, resetsAt: NOW + HOUR * 2 },
  ] };
  const last = { claude: read, codex: typedReading(0, NOW) };
  const failed = retainReadings(last, [["claude", null], ["codex", null]]);
  expect(failed).toEqual(last);
  expect(retainReadings(failed, [["codex", typedReading(80, NOW)]])).toEqual({ codex: typedReading(80, NOW) });
  const at = (age: number) => validReadings(failed, NOW + age);
  expect(at(HOUR - 1).claude?.remaining).toBe(0);
  expect(at(HOUR).claude?.remaining).toBe(20);
  expect(at(HOUR * 2)).toEqual({ codex: typedReading(0, NOW) });
});

import { describe, expect, it } from "vitest";
import { claudeReading, clientOf, codexReading, currentLimits, grokReading, percent, parseWait, retainReadings, typedReading, updateWait, waitFrom, type LimitWindow } from "./limits.ts";

const NOW = new Date(2026, 11, 16, 15, 0).getTime();
const HOUR = 3_600_000;

describe("updateWait", () => {
  const wait = waitFrom(NOW);
  const read = (windows: readonly LimitWindow[], at = NOW + 1) => ({ remaining: 0, at, windows });
  const spent = (resetsAt: number | null, label = "session") => ({ label, remaining: 0, resetsAt });
  const free = { label: "week", remaining: 40, resetsAt: NOW + 50 * HOUR };

  it("takes the reset of the used-up window and ends once at that time", () => {
    const known = updateWait(wait, read([spent(NOW + HOUR), free]), NOW + 1);
    expect(known).toMatchObject({ until: NOW + HOUR, isBack: false });
    expect(updateWait(known, read([spent(NOW + HOUR), free]), NOW + HOUR - 1)).toBe(known);
    const back = updateWait(known, undefined, NOW + HOUR);
    expect(back.isBack).toBe(true);
    expect(updateWait(back, read([spent(NOW + 9 * HOUR)], NOW + 2 * HOUR), NOW + 2 * HOUR)).toBe(back);
  });

  it("waits for the last reset when two windows are used up", () => {
    expect(updateWait(wait, read([spent(NOW + HOUR), spent(NOW + 9 * HOUR, "week")]), NOW + 1).until).toBe(NOW + 9 * HOUR);
    expect(updateWait(wait, read([spent(NOW + HOUR), spent(null, "week")]), NOW + 1).until).toBeNull();
  });

  it.each([
    ["there is no reading", undefined],
    ["the reading is older than the stop", read([spent(NOW + HOUR)], NOW - 1)],
    ["no shared window is used up", read([free, spent(NOW + HOUR, "Fable")])],
  ])("does not guess when %s", (_name, reading) => {
    expect(updateWait(wait, reading, NOW + 20 * HOUR)).toBe(wait);
  });

  it("without a reset time ends only when a later reading shows quota again", () => {
    const unknown = updateWait(wait, read([spent(null), free]), NOW + 1);
    expect(unknown).toMatchObject({ until: null, isBack: false });
    expect(updateWait(unknown, read([spent(null), free]), NOW + 6 * HOUR)).toBe(unknown);
    expect(updateWait(unknown, read([{ ...spent(null), remaining: 100 }, free], NOW + 6 * HOUR), NOW + 6 * HOUR).isBack).toBe(true);
  });

  it("ignores a damaged saved wait", () => {
    expect([undefined, {}, { since: NOW }, { since: "x", until: null }].map(parseWait)).toEqual([undefined, undefined, undefined, undefined]);
    expect(parseWait(wait)).toEqual({ ...wait, isRestored: true });
  });
});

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
      at: NOW - HOUR,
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

  it("knows which subscription a session uses", () => {
    expect([clientOf("claude-cli"), clientOf("grok")]).toEqual(["claude", "grok"]);
    expect([percent(12.4), percent(-1), percent("5")]).toEqual([12, null, null]);
  });
});

it("expires cached windows independently and bounds undated readings", () => {
  const read = { remaining: 0, at: NOW, windows: [
    { label: "session", remaining: 0, resetsAt: NOW + HOUR },
    { label: "week", remaining: 20, resetsAt: NOW + HOUR * 2 },
  ] };
  const last = { claude: read, codex: typedReading(0, NOW) };
  const failed = retainReadings(last, [["claude", null], ["codex", null]]);
  expect(failed).toEqual(last);
  expect(retainReadings(failed, [["codex", typedReading(80, NOW)]])).toEqual({ codex: typedReading(80, NOW) });
  const at = (age: number) => currentLimits(failed, {}, NOW + age);
  expect(at(599999).codex?.remaining).toBe(0);
  expect(at(600000).codex).toBeNull();
  expect(at(HOUR - 1).claude?.remaining).toBe(0);
  expect(at(HOUR).claude?.remaining).toBe(20);
  expect(at(HOUR * 2).claude).toBeNull();
});

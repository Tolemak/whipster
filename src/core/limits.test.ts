import { describe, expect, it } from "vitest";
import { claudeReading, clientOf, CLOCK_DRIFT_MS,codexReading, currentLimits, grokReading, LIMITS_EVERY_MS, percent, parseWait, READING_FOR_MS, retainReadings, typedReading, updateWait, validReadings, waitFrom, type LimitWindow } from "./limits.ts";

const NOW = new Date(2026, 11, 16, 15, 0).getTime();
const HOUR = 3_600_000;

describe("updateWait", () => {
  const wait = waitFrom(NOW);
  const read = (windows: readonly LimitWindow[], at = NOW + 1) => ({ remaining: 0, at, windows });
  const spent = (resetsAt: number | null, label = "session") => ({ label, remaining: 0, resetsAt });
  const free = { label: "week", remaining: 40, resetsAt: NOW + 50 * HOUR };
  const session = { label: "session", remaining: 80, resetsAt: NOW + 5 * HOUR };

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

  it("ends when the first full reading after the stop shows both windows available", () => {
    const back = updateWait(wait, read([session, free], NOW + 9 * HOUR), NOW + 9 * HOUR);
    expect(back).toMatchObject({ isBack: true, isTold: false });
    expect(updateWait(parseWait(wait)!, read([session, free], NOW + 9 * HOUR), NOW + 9 * HOUR).isBack).toBe(true);
  });

  it.each([
    ["was taken before the stop", read([session, free], NOW - 1)],
    ["holds only the session window", read([session])],
    ["holds only the week window", read([free])],
    ["holds no window", read([])],
    ["shows a used-up window of one model", read([session, free, spent(null, "Fable")])],
  ])("does not end when the only reading %s", (_name, reading) => {
    expect(updateWait(wait, reading, NOW + 9 * HOUR)).toBe(wait);
  });

  it("without a reset time ends only when a later reading shows quota again", () => {
    const unknown = updateWait(wait, read([spent(null), free]), NOW + 1);
    expect(unknown).toMatchObject({ until: null, isBack: false });
    expect(updateWait(unknown, read([spent(null), free]), NOW + 6 * HOUR)).toBe(unknown);
    expect(updateWait(unknown, read([{ ...spent(null), remaining: 100 }, free], NOW + 6 * HOUR), NOW + 6 * HOUR).isBack).toBe(true);
  });

  it("keeps waiting for the used-up week when a reading holds only the session window", () => {
    const known = updateWait(wait, read([spent(NOW + 50 * HOUR, "week"), session]), NOW + 1);
    const partial = updateWait(known, read([session], NOW + HOUR), NOW + HOUR);
    expect(partial).toMatchObject({ until: NOW + 50 * HOUR, isBack: false });
    expect(updateWait(partial, read([session, free], NOW + 2 * HOUR), NOW + 2 * HOUR).isBack).toBe(true);
    expect(updateWait(partial, read([session], NOW + 50 * HOUR), NOW + 50 * HOUR).isBack).toBe(true);
  });

  it("asks for each of two used-up windows, also in separate readings", () => {
    const known = updateWait(wait, read([spent(null), spent(null, "week")]), NOW + 1);
    const half = updateWait(known, read([session], NOW + 2), NOW + 2);
    expect(half).toMatchObject({ until: null, isBack: false });
    expect(updateWait(half, read([free], NOW + 3), NOW + 3).isBack).toBe(true);
  });

  it("ends with the later of two different resets", () => {
    const known = updateWait(wait, read([spent(NOW + HOUR), spent(NOW + 9 * HOUR, "week")]), NOW + 1);
    expect(updateWait(known, undefined, NOW + HOUR).isBack).toBe(false);
    const renewed = updateWait(known, read([session, spent(NOW + 9 * HOUR, "week")], NOW + 2 * HOUR), NOW + 2 * HOUR);
    expect(renewed).toMatchObject({ until: NOW + 9 * HOUR, isBack: false });
    expect(updateWait(renewed, undefined, NOW + 9 * HOUR).isBack).toBe(true);
  });

  it("moves the time when a reading after it still shows a used-up limit", () => {
    const known = updateWait(wait, read([spent(NOW + HOUR), free]), NOW + 1);
    const later = NOW + HOUR + 1;
    const moved = updateWait(known, read([spent(NOW + 6 * HOUR), free], later), later);
    expect(moved).toMatchObject({ until: NOW + 6 * HOUR, isBack: false });
    expect(updateWait(moved, undefined, NOW + 6 * HOUR).isBack).toBe(true);
  });

  it.each([
    ["no time", null],
    ["only the passed time", NOW + HOUR],
  ])("waits for proof when a used-up reading after the reset gives %s", (_name, resetsAt) => {
    const known = updateWait(wait, read([spent(NOW + HOUR), free]), NOW + 1);
    const reading = read([spent(resetsAt), free], NOW + HOUR);
    const unknown = updateWait(known, reading, NOW + HOUR);
    expect(unknown).toMatchObject({ until: null, isBack: false });
    expect(updateWait(unknown, reading, NOW + 2 * HOUR)).toBe(unknown);
    expect(updateWait(unknown, read([session], NOW + 2 * HOUR), NOW + 2 * HOUR).isBack).toBe(true);
  });

  it.each([
    ["there is no reading", undefined],
    ["the last reading is older than the stop", read([spent(NOW + 9 * HOUR)], NOW - 1)],
    ["the last reading is older than the reset", read([spent(NOW + HOUR), free], NOW + 2)],
  ])("trusts the passed time when %s", (_name, reading) => {
    const known = updateWait(wait, read([spent(NOW + HOUR), free]), NOW + 1);
    expect(updateWait(known, reading, NOW + HOUR - 1).isBack).toBe(false);
    expect(updateWait(known, reading, NOW + HOUR).isBack).toBe(true);
  });

  it("keeps a known time when an earlier reading leaves it out", () => {
    const known = updateWait(wait, read([spent(NOW + HOUR), free]), NOW + 1);
    expect(updateWait(known, read([spent(null), free], NOW + 2), NOW + 2)).toBe(known);
  });

  it("ignores a damaged saved wait", () => {
    const damaged = [
      undefined,
      {},
      { since: NOW },
      { since: "x", until: null },
      { since: NOW, until: null, spent: [{ label: "week" }] },
      { since: NOW, until: null, spent: [{ resetsAt: null }] },
    ];
    expect(damaged.map(parseWait)).toEqual(damaged.map(() => undefined));
    expect(parseWait(wait)).toEqual({ ...wait, isRestored: true });
    const known = updateWait(wait, read([spent(NOW + HOUR), spent(NOW + 9 * HOUR, "week")]), NOW + 1);
    expect(parseWait(JSON.parse(JSON.stringify(known)))).toEqual({ ...known, isRestored: true });
  });

  describe("saved without the used-up windows", () => {
    const old = (until: number | null, isRead = true, isBack = false) => parseWait({ since: NOW, until, isRead, isBack })!;

    it("ends at its time or once both windows are renewed", () => {
      const partial = updateWait(old(NOW + 9 * HOUR), read([session]), NOW + 1);
      expect(partial).toMatchObject({ until: NOW + 9 * HOUR, isBack: false });
      expect(updateWait(partial, undefined, NOW + 9 * HOUR).isBack).toBe(true);
      expect(updateWait(partial, read([free], NOW + 2), NOW + 2).isBack).toBe(true);
    });

    it("needs proof of both windows without a time", () => {
      const partial = updateWait(old(null), read([session]), NOW + 1);
      expect(partial.isBack).toBe(false);
      expect(updateWait(partial, read([session, free], NOW + 2), NOW + 2).isBack).toBe(true);
    });

    it("does not guess before the first full reading and does not repeat a notice", () => {
      const fresh = old(null, false);
      expect(updateWait(fresh, read([session]), NOW + 1)).toBe(fresh);
      expect(updateWait(fresh, read([session, free]), NOW + 1).isBack).toBe(true);
      expect(old(NOW + 1, true, true)).toMatchObject({ isBack: true, isTold: true });
    });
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

  it("does not know the limit from a reading of the future, apart from a small drift of the clock", () => {
    const read = { claude: { remaining: 40, at: NOW, windows: [{ label: "week", remaining: 40, resetsAt: NOW + 100 * HOUR }] } };
    const typed = { codex: typedReading(50, NOW) };
    const before = (ms: number) => currentLimits(read, typed, NOW - ms);
    expect(before(CLOCK_DRIFT_MS)).toMatchObject({ claude: { remaining: 40 }, codex: { remaining: 50 } });
    expect(before(CLOCK_DRIFT_MS + 1)).toMatchObject({ claude: null, codex: null });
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

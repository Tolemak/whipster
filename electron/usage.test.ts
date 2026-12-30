import { parseUsageLine } from "../src/core/usage.ts";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepUsage, readCcSwitch, readClaudeLimit, readCodexLimit, readGrokLimit, UsageLogs } from "./usage.ts";
import { makeHome, removeHome } from "./test-home.ts";

let home: string;
const answer = (id: string) =>
  `${JSON.stringify({ type: "assistant", timestamp: "2026-12-16T12:00:00Z", message: { id, model: "m", usage: { output_tokens: 1 } } })}\n`;

beforeEach(() => {
  home = makeHome("usage");
});

afterEach(async () => {
  await removeHome(home);
});

describe("UsageLogs", () => {
  it("reads logs again only when they grow and skips old ones", async () => {
    const folder = join(home, ".claude", "projects", "a");
    mkdirSync(folder, { recursive: true });
    const log = join(folder, "s.jsonl");
    writeFileSync(log, answer("1"));
    writeFileSync(join(folder, "notes.txt"), answer("2"));
    const logs = new UsageLogs(home);
    const first = await logs.read(["claude", "codex"], 0);
    expect(first).toHaveLength(1);
    expect((await logs.read(["claude"], 0))[0]).toBe(first[0]);
    appendFileSync(log, answer("3"));
    expect(await logs.read(["claude"], 0)).toHaveLength(2);
    expect(await logs.read(["claude"], Date.now() + 60_000)).toEqual([]);
  });
});

describe("keepUsage", () => {
  const entry = { id: "1", client: "claude", model: "m", at: 5, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheLong: 0 } as const;

  it("adds to the saved usage", () => {
    const path = join(home, "usage.json");
    keepUsage(path, [entry], {}, 0);
    expect(keepUsage(path, [{ ...entry, id: "2" }], {}, 0).entries.map(({ id }) => id)).toEqual(["1", "2"]);
  });

  it("still returns the usage when it cannot be saved, and logs why", ({ onTestFinished }) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => log.mockRestore());
    const path = join(home, "usage.json");
    mkdirSync(`${path}.whipster.tmp`);
    expect(keepUsage(path, [entry], {}, 0).entries).toEqual([entry]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("usage.json"));
  });
});

describe("limits from the tools", () => {
  const script = (code: string) => {
    const path = join(home, "tool.mjs");
    writeFileSync(path, code);
    return `node "${path}"`;
  };

  it("asks Claude Code", async () => {
    const command = script('console.log(JSON.stringify({ result: "Current session: 45% used" }))');
    expect((await readClaudeLimit(tmpdir(), command))?.remaining).toBe(55);
  });

  it("dates a reading from its start, so one begun before a stop does not look newer", async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1000 });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const reading = readClaudeLimit(tmpdir(), script('console.log(JSON.stringify({ result: "Current session: 45% used" }))'));
    vi.setSystemTime(9000);
    expect((await reading)?.at).toBe(1000);
  });

  it("asks the Codex server", async () => {
    const command = script(`
      import { createInterface } from "node:readline";
      console.log("starting");
      console.log("{broken");
      createInterface({ input: process.stdin }).on("line", (line) => {
        const { id } = JSON.parse(line);
        const rateLimits = { primary: { usedPercent: 20, windowDurationMins: 300 } };
        if (id) console.log(JSON.stringify({ id, result: { rateLimits } }));
      });
    `);
    expect((await readCodexLimit(tmpdir(), command))?.remaining).toBe(80);
  });

  it("asks Grok", async () => {
    const command = script(`
      import { createInterface } from "node:readline";
      createInterface({ input: process.stdin }).on("line", (line) => {
        const { id, method } = JSON.parse(line);
        const config = { creditUsagePercent: 1, currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY" } };
        console.log(JSON.stringify({ id, result: method === "_x.ai/billing" ? { config } : {} }));
      });
    `);
    expect((await readGrokLimit(tmpdir(), command))?.remaining).toBe(99);
  });

  it("closes a Codex server that answered but keeps running after its input ends", async ({ onTestFinished }) => {
    const mark = join(home, "pid");
    const command = script(`
      import { writeFileSync } from "node:fs";
      import { createInterface } from "node:readline";
      writeFileSync(${JSON.stringify(mark)}, String(process.pid));
      setInterval(() => {}, 1000);
      createInterface({ input: process.stdin }).on("line", (line) => {
        const { id } = JSON.parse(line);
        if (id) console.log(JSON.stringify({ id, result: { rateLimits: { primary: { usedPercent: 20, windowDurationMins: 300 } } } }));
      });
    `);
    expect((await readCodexLimit(tmpdir(), command))?.remaining).toBe(80);
    const pid = Number(readFileSync(mark, "utf8"));
    const isRunning = () => {
      try {
        process.kill(pid, 0);
        return process.platform !== "linux" || !/\) [ZX] [^)]*$/u.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
      } catch {
        return false;
      }
    };
    onTestFinished(() => {
      if (isRunning()) {
        process.kill(pid);
      }
    });
    await vi.waitFor(() => expect(isRunning()).toBe(false), 15_000);
  });

  it("gives up when the Codex server ends at once", async () => {
    expect(await readCodexLimit(tmpdir(), script("process.exit(0)"))).toBeNull();
  });
});

describe("readCcSwitch", () => {
  it("groups cc-switch requests and daily rollups, and gives nothing without its database", () => {
    expect(readCcSwitch(home)).toEqual([]);
    mkdirSync(join(home, ".cc-switch"));
    const db = new DatabaseSync(join(home, ".cc-switch", "cc-switch.db"));
    db.exec(`
      CREATE TABLE proxy_request_logs (request_id TEXT PRIMARY KEY, app_type TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER,
        cache_read_tokens INTEGER, cache_creation_tokens INTEGER, input_token_semantics INTEGER, total_cost_usd TEXT,
        cost_multiplier TEXT, status_code INTEGER, created_at INTEGER);
      CREATE TABLE usage_daily_rollups (date TEXT, app_type TEXT, model TEXT, request_count INTEGER, input_tokens INTEGER,
        output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_cost_usd TEXT, input_token_semantics INTEGER);
      INSERT INTO proxy_request_logs VALUES ('a', 'codex', 'gpt', 10, 2, 4, 0, 1, '0.5', '2', 200, 1797000000),
        ('b', 'codex', 'gpt', 10, 2, 4, 0, 1, '0.5', '2', 200, 1797000001), ('c', 'codex', 'gpt', 9, 9, 9, 9, 1, '9', '1', 500, 1797000002);
      INSERT INTO usage_daily_rollups VALUES ('2026-10-01', 'claude', 'opus', 3, 30, 3, 0, 0, '1.5', 0);
    `);
    db.close();
    const groups = readCcSwitch(home);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ app: "codex", model: "gpt", cacheInside: 1, requests: 2, input: 20, output: 4, cacheRead: 8, cost: 2 });
    expect(groups[1]).toMatchObject({ day: "2026-10-01", app: "claude", requests: 3, cost: 1.5 });
  });
});

it("skips broken messages before a valid reply", () => {
  expect(["{broken", '{"id":2}'].map(parseUsageLine)).toEqual([{}, { id: 2 }]);
});

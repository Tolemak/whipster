import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readClaudeLimit, readCodexLimit, readGrokLimit, UsageLogs } from "./usage.ts";

let home: string;
const answer = (id: string) =>
  `${JSON.stringify({ type: "assistant", timestamp: "2026-12-16T12:00:00Z", message: { id, model: "m", usage: { output_tokens: 1 } } })}\n`;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "whipster-usage-"));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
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

  it("asks the Codex server", async () => {
    const command = script(`
      import { createInterface } from "node:readline";
      console.log("starting");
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

  it("gives up when the Codex server ends at once", async () => {
    expect(await readCodexLimit(tmpdir(), script("process.exit(0)"))).toBeNull();
  });
});

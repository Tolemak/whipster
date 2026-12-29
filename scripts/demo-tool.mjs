import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

const HOUR_MS = 3_600_000;
const [name, ...args] = process.argv.slice(2);
const { used, tasks } = JSON.parse(readFileSync(join(import.meta.dirname, "demo-tool.json"), "utf8"));

const LIMITS = {
  codex: () => ({
    rateLimits: {
      primary: { usedPercent: used.codex, windowDurationMins: 300, resetsAt: Math.round((Date.now() + 2.5 * HOUR_MS) / 1000) },
      secondary: { usedPercent: 32, windowDurationMins: 10_080, resetsAt: Math.round((Date.now() + 97 * HOUR_MS) / 1000) },
    },
  }),
  grok: () => ({
    config: { creditUsagePercent: 12, currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", end: new Date(Date.now() + 139 * HOUR_MS).toISOString() } },
  }),
};

function answerLimits() {
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id } = JSON.parse(line);
    if (id !== undefined) {
      process.stdout.write(`${JSON.stringify({ id, result: LIMITS[name]() })}\n`);
    }
  });
}

async function work() {
  const file = args.indexOf("--prompt-file") + 1;
  const prompt = file > 0 ? readFileSync(args[file], "utf8") : await text(process.stdin);
  const task = tasks.find((item) => prompt.includes(item.text));
  if (task === undefined) {
    throw new Error("The demo has no such task.");
  }
  await sleep(task.workMs);
  for (const [path, content] of Object.entries(task.files)) {
    writeFileSync(path, content);
  }
  if (name === "grok") {
    const usage = { input_tokens: task.tokens, output_tokens: 0 };
    const events = [{ type: "text", data: task.report }, { type: "end", stopReason: "end_turn", usage }];
    process.stdout.write(events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  } else {
    process.stdout.write(`${task.report}\n`);
    process.stderr.write(`tokens used: ${task.tokens}\n`);
  }
}

if (args[0] === "--demo-check") {
  process.stdout.write(`${name} ${import.meta.dirname}`);
} else if (name === "claude") {
  const result = "Current session: 43% used · resets 11:30pm\nCurrent week (all models): 17% used · resets 11pm";
  process.stdout.write(`${JSON.stringify({ result })}\n`);
} else if (args[0] === "app-server" || args[0] === "agent") {
  answerLimits();
} else {
  await work();
}

import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { app, BrowserWindow } from "electron";
import { animate } from "./apng.mjs";

const FRAMES = 40;
const FRAME_MS = 100;
const ROUTING = {
  active: "shop",
  typed: Object.fromEntries(
    Object.entries({ grok: 99 }).map(([client, remaining]) => [client, { remaining, at: Date.now() }]),
  ),
  flows: [
    {
      id: "shop",
      name: "Coffee shop",
      main: "claude-desktop",
      pools: [
        { id: "a", name: "tests", providers: ["codex", "grok", "opencode"], pick: "smart", background: true, ask: false, shared: true },
        { id: "b", name: "Big refactors", providers: ["opencode", "codex"], pick: "order", background: true, ask: true },
      ],
    },
  ],
};
const root = fileURLToPath(new URL("..", import.meta.url));
const shots = join(root, "docs");
const person = mkdtempSync(join(tmpdir(), "whipster-person-"));
process.env.WHIPSTER_PERSON = person;
prepare(person);
const home = mkdtempSync(join(tmpdir(), "whipster-capture-"));
process.env.WHIPSTER_HOME = home;
writeFileSync(join(home, "tasks.json"), JSON.stringify(pastTasks(Date.now())));
app.commandLine.appendSwitch("lang", "en-US");
app.setAppPath(root);
app.setPath("userData", join(home, "profile"));
mkdirSync(shots, { recursive: true });

function pastTasks(now) {
  const run = { at: now - 3_600_000, source: "codex", pool: "tests", failure: null, moved: false, ms: 184_000, tokens: 41_000 };
  const task = {
    id: "12", from: "x", fromSource: "claude-desktop", to: "background:12", toSource: "grok", kind: "tests", text: "Cover the cart with tests",
    state: "done", result: "Added 14 tests.", decision: "wait", returned: true, background: true, tokens: 52_000, sentAt: now - 305_000, endedAt: now,
  };
  return {
    last: 12,
    tasks: [
      { ...task, id: "11", toSource: "codex", text: "Speed up the checkout tests", decision: "accept", tokens: 38_000, sentAt: now - 700_000, endedAt: now - 500_000 },
      task,
    ],
    history: {
      runs: [
        ...Array.from({ length: 9 }, (_, index) => ({ ...run, ms: run.ms + index * 9000 })),
        { ...run, failure: "limit", moved: true },
        ...Array.from({ length: 6 }, (_, index) => ({ ...run, source: "grok", ms: 240_000 + index * 8000, tokens: 56_000 })),
        { ...run, source: "opencode", pool: "Big refactors", failure: "check", ms: 1_260_000, tokens: null },
      ],
      decisions: [...Array.from({ length: 7 }, () => ({ ...run, verdict: "accept" })), { ...run, verdict: "redo" }, { ...run, source: "grok", verdict: "accept" }],
      answers: [{ at: now, answer: "allow", ms: 9000 }, { at: now, answer: "allow", ms: 14_000 }, { at: now, answer: "expired", ms: 240_000 }],
    },
  };
}

function put(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function fakeTool(name, code) {
  put(join(person, "bin", `${name}.mjs`), code);
  put(join(person, "bin", `${name}.cmd`), `@node "%~dp0${name}.mjs" %*\r\n`);
  put(join(person, "bin", name), `#!/bin/sh\nexec node "$(dirname "$0")/${name}.mjs" "$@"\n`);
  chmodSync(join(person, "bin", name), 0o755);
}

function prepare(folder) {
  const hooks = { hooks: { Stop: [{ hooks: [{ type: "command", command: "whipster-hook.mjs" }] }] } };
  for (const path of [".claude/settings.json", ".codex/hooks.json", ".grok/hooks/whipster.json"]) {
    put(join(folder, path), JSON.stringify(hooks));
  }
  const plan = "Current session: 43% used · resets 11:30pm\nCurrent week (all models): 17% used · resets 11pm";
  fakeTool("claude", `console.log(JSON.stringify({ result: ${JSON.stringify(plan)} }));`);
  const soon = Math.round(Date.now() / 1000);
  const rateLimits = {
    primary: { usedPercent: 4, windowDurationMins: 300, resetsAt: soon + 9000 },
    secondary: { usedPercent: 68, windowDurationMins: 10080, resetsAt: soon + 350000 },
  };
  fakeTool(
    "codex",
    `import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id } = JSON.parse(line);
  if (id) console.log(JSON.stringify({ id, result: ${JSON.stringify({ rateLimits })} }));
});`,
  );
  const billing = { config: { creditUsagePercent: 12, currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", end: new Date(Date.now() + 5e8).toISOString() } } };
  fakeTool(
    "grok",
    `import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id } = JSON.parse(line);
  console.log(JSON.stringify({ id, result: ${JSON.stringify(billing)} }));
});`,
  );
  process.env.PATH = `${join(folder, "bin")}${delimiter}${process.env.PATH}`;
  const models = ["claude-opus-5-5", "claude-sonnet-5-5"];
  const lines = Array.from({ length: 420 }, (_, index) =>
    JSON.stringify({
      type: "assistant",
      timestamp: new Date(Date.now() - (index % 7) * 86_400_000 - index * 1000).toISOString(),
      message: {
        id: `m${index}`,
        model: models[index % 3 === 0 ? 1 : 0],
        usage: { input_tokens: 900, output_tokens: 2500 + (index % 7) * 900, cache_read_input_tokens: 190_000, cache_creation_input_tokens: 6000 },
      },
    }),
  );
  put(join(folder, ".claude", "projects", "shop", "a.jsonl"), lines.join("\n"));
}

function windowOf(page) {
  const found = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith(page));
  if (found === undefined) {
    throw new Error(`no window ${page}`);
  }
  return found;
}

const capture = (page) => windowOf(page).webContents.capturePage();

async function shoot(page, name) {
  writeFileSync(join(shots, `${name}.png`), (await capture(page)).toPNG());
}

const run = (page, script) => windowOf(page).webContents.executeJavaScript(script);
const click = (page, selector) => run(page, `document.querySelector(${JSON.stringify(selector)}).click()`);

async function record(name, width) {
  const frames = await Array.fromAsync({ length: FRAMES }, async () => {
    const image = await capture("index.html");
    await sleep(FRAME_MS / 2);
    const { width: full, height } = image.getSize();
    const stage = image.crop({ x: 0, y: 0, width: full, height: Math.round(height * 0.66) });
    return stage.resize({ width, quality: "good" }).toPNG();
  });
  writeFileSync(join(shots, `${name}.png`), animate(frames, FRAME_MS));
}

async function appears(page, selector, tries = 40) {
  if (await run(page, `document.querySelector(${JSON.stringify(selector)}) !== null`)) {
    return;
  }
  if (tries === 0) {
    throw new Error(`${selector} did not appear`);
  }
  await sleep(250);
  await appears(page, selector, tries - 1);
}

async function recordDesktop() {
  const frames = await Array.fromAsync({ length: FRAMES }, async () => {
    const image = await capture("cat.html");
    await sleep(FRAME_MS / 2);
    const { width, height } = image.getSize();
    const stage = image.crop({ x: Math.round(width * 0.2), y: 0, width: Math.round(width * 0.45), height });
    return stage.resize({ width: 720, quality: "good" }).toPNG();
  });
  writeFileSync(join(shots, "desktop.png"), animate(frames, FRAME_MS));
}

async function desktopCat() {
  const set = (desktop) =>
    run("index.html", `window.whipster.getState().then(({ settings }) => window.whipster.saveSettings({ ...settings, desktop: ${desktop} }))`);
  const { steps } = await import("./demo.mjs");
  await set(true);
  await sleep(2500);
  await steps.prompt();
  await steps.tasks();
  const recording = recordDesktop();
  await sleep(800);
  await steps.stop();
  await recording;
  await set(false);
}

async function main() {
  await import("../dist-electron/main.js");
  await app.whenReady();
  await sleep(2500);
  const { steps } = await import("./demo.mjs");
  await steps.prompt();
  await steps.codex();
  await steps.tasks();
  const safe = await steps.safe();
  const answer = steps.ask();
  await appears("index.html", ".approval");
  await sleep(800);
  await shoot("index.html", "approval");
  await sleep(1500);
  await click("index.html", ".allow");
  const asked = await answer;
  const recording = record("demo", 480);
  await sleep(1200);
  const stopped = await steps.stop();
  await recording;
  await shoot("index.html", "panel");
  await desktopCat();
  windowOf("index.html").setContentSize(980, 1500);
  await run("index.html", `window.whipster.saveRouting(${JSON.stringify(ROUTING)})`);
  await click("index.html", "#tab-router");
  await sleep(2500);
  await shoot("index.html", "router");
  await run("index.html", 'document.querySelector(".stats").scrollIntoView({ block: "center" })');
  await sleep(500);
  writeFileSync(join(home, "results.png"), (await capture("index.html")).toPNG());
  windowOf("index.html").setContentSize(980, 1400);
  await click("index.html", "#tab-usage");
  await sleep(4000);
  await shoot("index.html", "usage");
  await Array.fromAsync(["shift", "connections", "settings"], async (tab) => {
    await click("index.html", `#tab-${tab}`);
    await sleep(1800);
    writeFileSync(join(home, `${tab}.png`), (await capture("index.html")).toPNG());
  });
  process.stdout.write(`${JSON.stringify({ home, safe, asked, stopped }, null, 2)}\n`);
  app.quit();
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  app.exit(1);
});

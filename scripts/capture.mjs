import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { app, BrowserWindow, nativeTheme } from "electron";
import { animate } from "./apng.mjs";
import { placesOf } from "./demo-home.mjs";
import { actionsOf, closeSessions, frameName, openSessions, play, problemsIn, recordFrames } from "./demo-player.mjs";
import { FRAME_MS, LENGTH_MS, STEPS } from "./demo-scenario.mjs";

const PANEL = "index.html";
const STILL_FRAMES = 40;
const TRIES = 60;
const RETRY_MS = 250;
const TODOS = [
  { content: "Add the checkout page", status: "completed" },
  { content: "Write checkout tests", status: "pending" },
  { content: "Update the menu", status: "pending" },
];
const ROUTING = {
  active: "shop",
  typed: { grok: { remaining: 99, at: Date.now() } },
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
const release = join(root, "release");
const frames = join(release, "demo-frames");
const isRecording = process.argv.includes("--record");
const isStills = process.argv.includes("--stills");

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

function prepare() {
  if (!process.env.WHIPSTER_DEMO) {
    throw new Error("Start the demo with npm run demo, npm run capture or npm run stills, so that it works in a temporary folder.");
  }
  const places = placesOf(process.env.WHIPSTER_DEMO);
  app.commandLine.appendSwitch("lang", "en-US");
  if (isRecording) {
    app.commandLine.appendSwitch("force-device-scale-factor", "1");
  }
  app.setAppPath(root);
  app.setPath("userData", join(places.root, "profile"));
  nativeTheme.themeSource = "light";
  if (isStills) {
    writeFileSync(join(places.data, "tasks.json"), JSON.stringify(pastTasks(Date.now())));
  } else {
    globalThis.fetch = () => Promise.reject(new Error("The demo does not use the network."));
  }
  return { ...places, env: process.env, pace: 1 };
}

const findWindow = (page) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith(page));

function windowOf(page) {
  const found = findWindow(page);
  if (found === undefined) {
    throw new Error(`no window ${page}`);
  }
  return found;
}

const capture = (page) => windowOf(page).webContents.capturePage();
const run = (page, script) => windowOf(page).webContents.executeJavaScript(script);

async function shoot(name) {
  writeFileSync(join(shots, `${name}.png`), (await capture(PANEL)).toPNG());
}

async function appears(selector, tries = TRIES) {
  const isThere = findWindow(PANEL) !== undefined && (await run(PANEL, `document.querySelector(${JSON.stringify(selector)}) !== null`));
  if (isThere) {
    return;
  }
  if (tries === 0) {
    throw new Error(`${selector} did not appear`);
  }
  await sleep(RETRY_MS);
  await appears(selector, tries - 1);
}

async function click(selector) {
  await appears(selector);
  await run(PANEL, `document.querySelector(${JSON.stringify(selector)}).click()`);
}

const panel = { appears, click };

async function playScenario(demo, sessions) {
  const playing = play({ steps: STEPS, lengthMs: LENGTH_MS, actions: actionsOf({ demo, sessions, panel }) });
  if (isRecording) {
    rmSync(frames, { recursive: true, force: true });
    mkdirSync(frames, { recursive: true });
    const recording = recordFrames({
      total: LENGTH_MS / FRAME_MS,
      frameMs: FRAME_MS,
      capture: async () => (await capture(PANEL)).toPNG(),
      write: (index, picture) => writeFileSync(join(frames, frameName(index)), picture),
    });
    await Promise.all([playing, recording]);
  } else {
    await playing;
  }
  const { tasks } = await run(PANEL, "window.whipster.getState()");
  const problems = problemsIn(tasks);
  if (problems.length > 0) {
    throw new Error(`The demo did not go as planned: ${problems.join("; ")}`);
  }
  if (isRecording) {
    process.stdout.write(`${LENGTH_MS / FRAME_MS} frames are in ${frames}. Make the video with: npm run video\n`);
  }
}

async function animatePage(page, name, finish) {
  const pictures = await Array.fromAsync({ length: STILL_FRAMES }, async () => {
    const image = await capture(page);
    await sleep(FRAME_MS / 2);
    return finish(image).toPNG();
  });
  writeFileSync(join(shots, `${name}.png`), animate(pictures, FRAME_MS));
}

function stageOf(image) {
  const { width, height } = image.getSize();
  return image.crop({ x: Math.round(width * 0.2), y: 0, width: Math.round(width * 0.45), height }).resize({ width: 720, quality: "good" });
}

async function desktopCat(actions, stop) {
  const set = (desktop) =>
    run(PANEL, `window.whipster.getState().then(({ settings }) => window.whipster.saveSettings({ ...settings, desktop: ${desktop} }))`);
  await set(true);
  await sleep(2500);
  await actions.prompt({ session: "shop", text: "Build the checkout" });
  await actions.plan({ session: "shop", todos: TODOS });
  const recording = animatePage("cat.html", "desktop", stageOf);
  await sleep(800);
  await stop();
  await recording;
  await set(false);
}

async function takeStills(demo, sessions) {
  const actions = actionsOf({ demo, sessions, panel });
  const stop = () => sessions.shop.hook("Stop", { last_assistant_message: "The page is ready." });
  await actions.prompt({ session: "shop", text: "Build the checkout" });
  await actions.prompt({ session: "api", text: "Add an endpoint for orders" });
  await actions.plan({ session: "shop", todos: TODOS });
  await sessions.shop.hook("PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm test" } });
  await actions.ask({ session: "shop", command: "npm install express" });
  await sleep(800);
  await shoot("approval");
  await sleep(1500);
  await actions.allow();
  const recording = animatePage(PANEL, "demo", (image) => image.resize({ width: 480, quality: "good" }));
  await sleep(1200);
  await stop();
  await recording;
  await shoot("panel");
  await desktopCat(actions, stop);
  windowOf(PANEL).setContentSize(980, 1500);
  await run(PANEL, `window.whipster.saveRouting(${JSON.stringify(ROUTING)})`);
  await click("#tab-router");
  await sleep(2500);
  await shoot("router");
  windowOf(PANEL).setContentSize(980, 1400);
  await click("#tab-usage");
  await sleep(4000);
  await shoot("usage");
}

async function main() {
  const demo = prepare();
  if (!existsSync(join(root, "dist-electron", "main.js"))) {
    throw new Error("Build the app first with: npm run build");
  }
  await import("../dist-electron/main.js");
  await app.whenReady();
  await appears("#tab-home");
  await sleep(2500);
  const sessions = openSessions(demo);
  try {
    await (isStills ? takeStills(demo, sessions) : playScenario(demo, sessions));
  } finally {
    await closeSessions(sessions);
  }
  app.quit();
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  app.exit(1);
});

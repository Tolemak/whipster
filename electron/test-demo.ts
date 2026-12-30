import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { placesOf } from "../scripts/demo-home.mjs";
import { actionsOf, closeSessions, openSessions, PLACES, play, problemsIn } from "../scripts/demo-player.mjs";
import { LENGTH_MS, STEPS, TASKS } from "../scripts/demo-scenario.mjs";
import { currentLimits, retainReadings, type Readings } from "../src/core/limits.ts";
import { Router } from "../src/core/router.ts";
import { isAllowedCommand } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import { CLIENTS } from "../src/core/types.ts";
import { ConfigFile } from "./config.ts";
import { connections } from "./integrations.ts";
import { findCommit, readChange, settleChange, startJob } from "./jobs.ts";
import { createBridgeServer, listen } from "./server.ts";
import { writeJson } from "./store.ts";
import { readCodexLimit, readGrokLimit } from "./usage.ts";
import { SessionWindows } from "./windows.ts";
import { repoOfWorktree } from "./worktree.ts";

const TRIES = 2400;
const RETRY_MS = 25;
const [file = "", speed = "1"] = process.argv.slice(2);
const pace = Number(speed);
const demo = { ...placesOf(process.env.WHIPSTER_DEMO ?? ""), env: process.env, pace };

const config = new ConfigFile(demo.data, resolve("bridge"));
const windows = new SessionWindows(process.platform);
const connected = connections(demo.person);
const runs = join(demo.data, "runs");
const token = "demo";
let readings: Readings = {};

async function refreshLimits(): Promise<void> {
  readings = retainReadings(readings, [["codex", await readCodexLimit(demo.data)], ["grok", await readGrokLimit(demo.data)]]);
}

const supervisor = new Supervisor({ settings: () => config.settings, onChange: () => {}, onCount: () => {}, now: Date.now, waitMs: 60_000 });
const router = new Router({
  routing: () => config.routing,
  limits: () => currentLimits(readings, {}, Date.now()),
  sessions: () => supervisor.snapshot().sessions,
  inScope: (session) => supervisor.inScope(session),
  realPath: (path) => (existsSync(path) ? path : null),
  repoOf: repoOfWorktree,
  findCommit,
  readChange: (cwd, place, name) => readChange(runs, cwd, place, name),
  confirm: () => Promise.resolve("nobody"),
  isKnownCheck: (folder, check) => isAllowedCommand(config.settings, folder, check),
  rememberCheck: () => {},
  canLaunch: (client) => connected[client],
  launch: (job, finish, onPlace) => startJob(job, { folder: runs, runners: {}, timeoutMs: 60_000 }, finish, onPlace),
  settle: (cwd, place, verdict, seal) => settleChange(runs, cwd, place, verdict, seal),
  onChange: () => {},
  waitMs: () => 1000,
  now: Date.now,
});
const bridgeHash = createHash("sha256").update(readFileSync(resolve("bridge/whipster-mcp.mjs"))).digest("hex");
const server = createBridgeServer({ supervisor, windows, router, token, bridgeHash, onTurnEnd: () => {} });

const seen: string[] = [];
const approval = () => supervisor.snapshot().approvals[0];
const change = () => router.snapshot().find(({ decision }) => decision === "wait");

async function found<T>(read: () => T | undefined, tries = TRIES): Promise<T> {
  const value = read();
  if (value !== undefined) {
    return value;
  }
  if (tries === 0) {
    throw new Error(`nothing to click, tasks: ${JSON.stringify(router.snapshot())}`);
  }
  await sleep(RETRY_MS);
  return found(read, tries - 1);
}

const clicks: Record<string, () => Promise<void>> = {
  [PLACES.allow]: async () => supervisor.decide((await found(approval)).id, "allow"),
  [PLACES.report]: async () => {
    const { result } = await found(change);
    seen.push(result);
  },
  [PLACES.accept]: async () => router.decideByUser((await found(change)).id, "accept"),
  [PLACES.refresh]: refreshLimits,
  [PLACES.tab("usage")]: () => Promise.resolve(),
  [PLACES.tab("home")]: () => Promise.resolve(),
};

const panel = {
  appears: async (selector: string) => {
    if (selector !== PLACES.approval) {
      throw new Error(`unknown place ${selector}`);
    }
    const { detail } = await found(approval);
    const { sessions } = supervisor.snapshot();
    seen.push(detail, sessions.map(({ source, state }) => `${source} ${state}`).toSorted().join(", "));
  },
  click: (selector: string) => clicks[selector]?.() ?? Promise.reject(new Error(`unknown place ${selector}`)),
};

writeJson(join(demo.data, "bridge.json"), { port: await listen(server), token });
await refreshLimits();
const sessions = openSessions(demo);
try {
  await play({ steps: STEPS, lengthMs: LENGTH_MS, actions: actionsOf({ demo, sessions, panel }), pace });
  const names = Object.values(TASKS).flatMap((task) => Object.keys(task.files));
  const shop = join(demo.projects, "coffee-shop");
  const report = {
    connected: CLIENTS.filter((client) => connected[client]),
    problems: problemsIn(router.snapshot()),
    sources: router.snapshot().map(({ toSource }) => toSource),
    seen,
    files: Object.fromEntries(names.map((name) => [name, readFileSync(join(shop, name), "utf8")])),
  };
  writeFileSync(file, JSON.stringify(report));
} finally {
  await closeSessions(sessions);
  router.stopAll();
  server.close();
  server.closeAllConnections();
}

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { delimiter, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { environmentOf, makeDemo, placesOf, removeDemo, runInDemo } from "../scripts/demo-home.mjs";
import { actionsOf, closeSessions, frameName, openSession, openSessions, PLACES, play, problemsIn, recordFrames } from "../scripts/demo-player.mjs";
import { CHAPTERS, FLOW, FRAME_MS, LENGTH_MS, PROJECTS, SESSIONS, STEPS, TASKS } from "../scripts/demo-scenario.mjs";
import { makeVideo, videoArguments } from "../scripts/video.mjs";
import { currentLimits, retainReadings, type Readings } from "../src/core/limits.ts";
import { Router } from "../src/core/router.ts";
import { isAllowedCommand } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import { CLIENTS } from "../src/core/types.ts";
import { ConfigFile } from "./config.ts";
import { connections } from "./integrations.ts";
import { settleChange, startJob } from "./jobs.ts";
import { createBridgeServer, listen } from "./server.ts";
import { writeJson } from "./store.ts";
import { makeHome, removeHome } from "./test-home.ts";
import { readCodexLimit, readGrokLimit } from "./usage.ts";
import { SessionWindows } from "./windows.ts";
import { repoOfWorktree } from "./worktree.ts";

const PACE = 0.1;
const PATIENCE = { timeout: 60_000, interval: 25 };

interface Step {
  readonly at: number;
  readonly chapter: string;
  readonly action: string;
  readonly session?: string;
  readonly task?: string;
}

const steps: readonly Step[] = STEPS;

let home: string;

beforeEach(() => {
  home = makeHome("demo-test");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await removeHome(home);
});

function fakeClock() {
  let time = 1000;
  return {
    now: () => time,
    wait: (ms: number) => {
      time += ms;
      return Promise.resolve();
    },
  };
}

describe("the scenario", () => {
  it("tells the whole story in the agreed order", () => {
    expect(CHAPTERS).toEqual(["sessions", "waiting", "consent", "handover", "accepted", "limit"]);
    expect(Array.from(new Set(steps.map(({ chapter }) => chapter)))).toEqual(CHAPTERS);
    const order = steps.map(({ chapter }) => CHAPTERS.indexOf(chapter));
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });

  it("lasts 55 to 65 seconds and every step starts after the one before", () => {
    expect(LENGTH_MS).toBeGreaterThanOrEqual(55_000);
    expect(LENGTH_MS).toBeLessThanOrEqual(65_000);
    const times = steps.map(({ at }) => at);
    expect(times).toEqual(Array.from(new Set(times)).toSorted((a, b) => a - b));
    expect(times.at(-1)).toBeLessThan(LENGTH_MS);
  });

  it("names an existing session or task in every step", () => {
    const wrong = steps.filter(({ session, task }) =>
      (session === undefined && task === undefined) ||
      (session !== undefined && !Object.hasOwn(SESSIONS, session)) ||
      (task !== undefined && !Object.hasOwn(TASKS, task)));
    expect(wrong).toEqual([]);
  });

  it("has a project for every session and a sender and an agent of the pool for every task", () => {
    for (const { project } of Object.values(SESSIONS)) {
      expect(Object.keys(PROJECTS)).toContain(project);
    }
    for (const { from, to, kind } of Object.values(TASKS)) {
      expect(Object.keys(SESSIONS)).toContain(from);
      expect(FLOW.pools.find(({ name }) => name === kind)?.providers).toContain(to);
    }
  });

  it("shows several sessions, then sends every task before it is accepted", () => {
    const working = steps.filter(({ action }) => action === "prompt").map(({ session }) => session);
    expect(new Set(working).size).toBeGreaterThanOrEqual(3);
    for (const name of Object.keys(TASKS)) {
      expect(steps.filter(({ task }) => task === name).map(({ action }) => action).filter((action) => action !== "report")).toEqual(["send", "accept"]);
    }
  });
});

describe("the demo folder", () => {
  it.each(["linux", "win32"])("keeps the settings, sessions and secrets of the user out on %s", (platform) => {
    const places = placesOf(join(home, "root"));
    const path = platform === "win32" ? "Path" : "PATH";
    const env: Record<string, string | undefined> = environmentOf({
      [path]: "tools", HOME: "real", USERPROFILE: "real", APPDATA: "real", LOCALAPPDATA: "real", XDG_CONFIG_HOME: "real", SHELL: "/bin/bash",
      WHIPSTER_HOME: "real", WHIPSTER_PERSON: "real", WHIPSTER_RUN: "1", CLAUDE_PID: "7", GH_TOKEN: "secret", SystemRoot: "windows",
    }, places);
    expect(Object.values(env).filter((value) => value === "real" || value === "secret")).toEqual([]);
    const folders = ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "TMPDIR", "TEMP", "TMP", "WHIPSTER_HOME", "WHIPSTER_PERSON"];
    expect(folders.filter((name) => env[name]?.startsWith(places.root) !== true)).toEqual([]);
    expect(env.SHELL).toBeUndefined();
    expect(env.WHIPSTER_RUN).toBeUndefined();
    expect(env.CLAUDE_PID).toBeUndefined();
    expect(env.SYSTEMROOT).toBe("windows");
    expect(env.PATH?.split(delimiter)[0]).toBe(places.bin);
    expect(env.PATH?.split(delimiter).at(-1)).toBe("tools");
  });

  it("finds the access file of the display although the home folder is another one", () => {
    const places = placesOf(home);
    const of = (base: object) => (environmentOf(base, places) as Record<string, string | undefined>).XAUTHORITY;
    expect(of({ DISPLAY: ":0", HOME: "/home/me" })).toBe(join("/home/me", ".Xauthority"));
    expect(of({ DISPLAY: ":99", HOME: "/home/me", XAUTHORITY: "/tmp/xvfb" })).toBe("/tmp/xvfb");
    expect(of({ HOME: "/home/me" })).toBeUndefined();
  });

  it("passes the exit code on and removes the folder, also when the program fails or is missing", async () => {
    const note = join(home, "note");
    const code = `require("node:fs").writeFileSync(process.argv[1], process.env.WHIPSTER_DEMO + "\\n" + require("node:os").homedir()); process.exit(3)`;
    vi.stubEnv("TMPDIR", home);
    vi.stubEnv("TEMP", home);
    vi.stubEnv("TMP", home);
    expect(await runInDemo(process.execPath, ["-e", code, note])).toBe(3);
    const [root = "", person = ""] = readFileSync(note, "utf8").split("\n");
    expect(person).toBe(join(root, "person"));
    expect(existsSync(root)).toBe(false);
    await expect(runInDemo(join(home, "missing"), [])).rejects.toThrow("ENOENT");
    expect(readdirSync(home)).toEqual(["note"]);
  });
});

describe("the player", () => {
  it("does every step at its time and fills the whole length", async () => {
    const clock = fakeClock();
    const done: [string, number][] = [];
    const note = (name: string) => () => {
      done.push([name, clock.now() - 1000]);
      return clock.wait(300);
    };
    await play({ steps: [{ at: 100, action: "a" }, { at: 200, action: "b" }, { at: 900, action: "a" }], lengthMs: 2000, actions: { a: note("a"), b: note("b") }, ...clock });
    expect(done).toEqual([["a", 100], ["b", 400], ["a", 900]]);
    expect(clock.now()).toBe(3000);
  });

  it("stops at a step that fails", async () => {
    const after = vi.fn<() => void>();
    const actions = { bad: () => Promise.reject(new Error("no card")), after };
    await expect(play({ steps: [{ at: 0, action: "bad" }, { at: 1, action: "after" }], lengthMs: 2, actions, ...fakeClock() })).rejects.toThrow("no card");
    expect(after).not.toHaveBeenCalled();
  });

  it("numbers the frames and repeats the last picture for late ones", async () => {
    const clock = fakeClock();
    let taken = 0;
    const written: [string, number][] = [];
    await recordFrames({
      total: 6,
      frameMs: 100,
      capture: async () => {
        taken += 1;
        await clock.wait(taken === 2 ? 250 : 10);
        return taken;
      },
      write: (index: number, picture: number) => written.push([frameName(index), picture]),
      ...clock,
    });
    expect(written).toEqual([
      ["frame-00001.png", 1], ["frame-00002.png", 2], ["frame-00003.png", 2], ["frame-00004.png", 3], ["frame-00005.png", 4], ["frame-00006.png", 5],
    ]);
  });

  it("names tasks that did not end as planned", () => {
    expect(problemsIn([{ title: TASKS.tests.title, toSource: "grok", failure: "check", decision: "wait", state: "done" }])).toEqual([
      `"${TASKS.tests.title}" ended at grok with check, not accepted from codex`,
      `"${TASKS.discount.title}" was not sent`,
    ]);
  });
});

describe("the video step", () => {
  it("says how to go on when frames or ffmpeg are missing", () => {
    const output = join(home, "demo.mp4");
    expect(() => makeVideo({ frames: home, output })).toThrow("npm run capture");
    writeFileSync(join(home, frameName(0)), "");
    expect(() => makeVideo({ frames: home, output, program: join(home, "no-ffmpeg") })).toThrow("ffmpeg was not found. Install it from https://ffmpeg.org/download.html");
    expect(() => makeVideo({ frames: home, output, program: process.execPath, args: ["-e", "process.exit(4)"] })).toThrow("exit code 4");
    expect(makeVideo({ frames: home, output, program: process.execPath, args: ["-e", ""] })).toBe(output);
  });

  it("plays the frames at the speed they were recorded", () => {
    const args = videoArguments("frames", "demo.mp4");
    expect(args[args.indexOf("-framerate") + 1]).toBe(String(1000 / FRAME_MS));
    expect(args[args.indexOf("-i") + 1]).toBe(join("frames", "frame-%05d.png"));
    expect(args.at(-1)).toBe("demo.mp4");
  });
});

function startApp(demo: ReturnType<typeof makeDemo>) {
  const config = new ConfigFile(demo.data, resolve("bridge"));
  const windows = new SessionWindows(process.platform);
  const connected = connections(demo.person);
  const runs = join(demo.data, "runs");
  const token = "demo";
  let readings: Readings = {};
  const refreshLimits = async () => {
    readings = retainReadings(readings, [["codex", await readCodexLimit(demo.data)], ["grok", await readGrokLimit(demo.data)]]);
  };
  const supervisor = new Supervisor({ settings: () => config.settings, onChange: () => {}, onCount: () => {}, now: Date.now, waitMs: 60_000 });
  const router = new Router({
    routing: () => config.routing,
    limits: () => currentLimits(readings, {}, Date.now()),
    sessions: () => supervisor.snapshot().sessions,
    inScope: (session) => supervisor.inScope(session),
    realPath: (path) => (existsSync(path) ? path : null),
    repoOf: repoOfWorktree,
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
  const server: Server = createBridgeServer({ supervisor, windows, router, token, bridgeHash, onTurnEnd: () => {} });
  const listening = listen(server).then((port) => writeJson(join(demo.data, "bridge.json"), { port, token }));
  return { supervisor, router, server, listening, refreshLimits, connected };
}

describe("the whole demo", () => {
  it("goes as planned with the real router, bridge, checks and worktrees", { timeout: 180_000 }, async ({ onTestFinished }) => {
    const demo = makeDemo({ pace: PACE });
    onTestFinished(() => removeDemo(demo));
    Object.entries(demo.env).forEach(([name, value]) => vi.stubEnv(name, String(value)));
    const { supervisor, router, server, listening, refreshLimits, connected } = startApp(demo);
    onTestFinished(() => {
      router.stopAll();
      server.close();
      server.closeAllConnections();
    });
    await listening;
    await refreshLimits();
    expect(CLIENTS.filter((client) => connected[client])).toEqual(["claude", "codex", "grok"]);

    const seen: string[] = [];
    const approval = () => supervisor.snapshot().approvals[0];
    const change = () => router.snapshot().find(({ decision }) => decision === "wait");
    const found = <T>(read: () => T | undefined) => vi.waitFor(() => {
      const value = read();
      if (value === undefined) {
        throw new Error(`nothing to click, tasks: ${JSON.stringify(router.snapshot())}`);
      }
      return value;
    }, PATIENCE);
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
        expect(selector).toBe(PLACES.approval);
        const { detail } = await found(approval);
        seen.push(detail);
        const { sessions } = supervisor.snapshot();
        seen.push(sessions.map(({ source, state }) => `${source} ${state}`).toSorted().join(", "));
      },
      click: (selector: string) => clicks[selector]?.() ?? Promise.reject(new Error(`unknown place ${selector}`)),
    };
    const sessions = openSessions(demo);
    onTestFinished(() => closeSessions(sessions));
    await play({ steps: STEPS, lengthMs: LENGTH_MS, actions: actionsOf({ demo, sessions, panel }), pace: PACE });

    expect(problemsIn(router.snapshot())).toEqual([]);
    expect(router.snapshot().map(({ toSource }) => toSource)).toEqual(["codex", "grok"]);
    expect(seen[0]).toBe("npm install express");
    expect(seen[1]).toBe("claude-desktop waiting, codex working, grok working");
    expect(seen[2]).toContain('Check "npm test", attempt 1: passed');
    const shop = join(demo.projects, "coffee-shop");
    for (const { files } of Object.values(TASKS)) {
      for (const [path, content] of Object.entries(files)) {
        expect(readFileSync(join(shop, path), "utf8")).toBe(content);
      }
    }
  });

  it("ends the waiting calls of a session that is closed", async ({ onTestFinished }) => {
    mkdirSync(join(home, "projects", "coffee-shop"), { recursive: true });
    const shop = openSession("shop", { env: { ...process.env, WHIPSTER_HOME: home }, projects: join(home, "projects") });
    onTestFinished(() => shop.close());
    const call = shop.hook("UserPromptSubmit", { prompt: "x" });
    await Promise.all([expect(call).rejects.toThrow("session of the demo ended"), shop.close()]);
  });
});

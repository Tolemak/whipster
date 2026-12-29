import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENTS, checkTools, environmentOf, makeDemo, placesOf, removeDemo, runInDemo } from "../scripts/demo-home.mjs";
import { familyOf } from "../scripts/demo-processes.mjs";
import { frameName, openSession, play, problemsIn, recordFrames } from "../scripts/demo-player.mjs";
import { CHAPTERS, FLOW, FRAME_MS, LENGTH_MS, PROJECTS, SESSIONS, STEPS, TASKS } from "../scripts/demo-scenario.mjs";
import { makeVideo, videoArguments } from "../scripts/video.mjs";
import { gitIn, makeHome, removeHome } from "./test-home.ts";

const PACE = 0.1;
const PATIENCE = { timeout: 60_000, interval: 25 };

interface Step {
  readonly at: number;
  readonly chapter: string;
  readonly action: string;
  readonly session?: string;
  readonly task?: string;
}

interface Report {
  readonly connected: readonly string[];
  readonly problems: readonly string[];
  readonly sources: readonly string[];
  readonly seen: readonly string[];
  readonly files: Readonly<Record<string, string>>;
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

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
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
  it.each(["linux", "win32"] as const)("keeps the settings, sessions, programs and secrets of the user out on %s", (platform) => {
    const places = placesOf(join(home, "root"));
    const mixed = join(home, "mixed");
    const clean = join(home, "git");
    for (const file of [join(mixed, "git.exe"), join(mixed, "claude.cmd"), join(clean, "git.exe")]) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "", { mode: 0o755 });
    }
    const path = platform === "win32" ? "Path" : "PATH";
    const env: Record<string, string | undefined> = environmentOf({
      [path]: [mixed, clean].join(delimiter), PATHEXT: ".COM;.EXE", HOME: "real", USERPROFILE: "real", APPDATA: "real", LOCALAPPDATA: "real",
      XDG_CONFIG_HOME: "real", SHELL: "/bin/bash", WHIPSTER_HOME: "real", WHIPSTER_PERSON: "real", WHIPSTER_RUN: "1", CLAUDE_PID: "7",
      GH_TOKEN: "secret", SystemRoot: "windows", GIT_DIR: "real", GIT_WORK_TREE: "real", NPM_CONFIG_USERCONFIG: "real", npm_config_prefix: "real",
    }, places, platform);
    expect(Object.values(env).filter((value) => value === "real" || value === "secret")).toEqual([]);
    const folders = ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "TMPDIR", "TEMP", "TMP", "WHIPSTER_HOME", "WHIPSTER_PERSON"];
    expect(folders.filter((name) => env[name]?.startsWith(places.root) !== true)).toEqual([]);
    expect(env.SHELL).toBeUndefined();
    expect(env.WHIPSTER_RUN).toBeUndefined();
    expect(env.CLAUDE_PID).toBeUndefined();
    expect(env.SYSTEMROOT).toBe("windows");
    const parts = env.PATH?.split(delimiter) ?? [];
    const own = platform === "win32" ? [places.bin, clean] : [places.bin];
    expect(parts.slice(0, own.length)).toEqual(own);
    expect(parts.slice(own.length).every((folder) => platform === "win32" && folder.startsWith("windows"))).toBe(true);
    expect(platform !== "win32" || env.PATHEXT?.split(";").includes(".CMD")).toBe(true);
  });

  it("asks for another Git when Windows has it only next to real agents", () => {
    for (const name of ["git.exe", "codex.cmd"]) {
      writeFileSync(join(home, name), "", { mode: 0o755 });
    }
    expect(() => environmentOf({ PATH: home }, placesOf(home), "win32")).toThrow("Git for Windows");
  });

  it("never starts a real agent, also when a made-up one cannot run", ({ onTestFinished }) => {
    const tools = join(home, "tools");
    const started = join(home, "started");
    mkdirSync(tools);
    for (const name of AGENTS) {
      writeFileSync(join(tools, name), `#!/bin/sh\necho real > "${started}"\n`, { mode: 0o755 });
      writeFileSync(join(tools, `${name}.cmd`), `@echo real > "${started}"\r\n`);
    }
    const demo = makeDemo({ base: { ...process.env, PATH: [tools, process.env.PATH].join(delimiter) } });
    onTestFinished(() => removeDemo(demo));
    const start = (name: string) => spawnSync(`${name} --demo-check`, { shell: true, env: demo.env, cwd: demo.temp, encoding: "utf8" });
    expect(AGENTS.map((name) => start(name).stdout)).toEqual(AGENTS.map((name) => `${name} ${demo.bin}`));
    for (const name of AGENTS) {
      rmSync(join(demo.bin, name), { force: true });
      rmSync(join(demo.bin, `${name}.cmd`), { force: true });
      expect(start(name).status).not.toBe(0);
    }
    expect(existsSync(started)).toBe(false);
    expect(() => checkTools(demo, demo.env)).toThrow('The demo did not start, because "claude"');
  });

  it("does not start when a made-up agent is found but does not answer", ({ onTestFinished }) => {
    const demo = makeDemo();
    onTestFinished(() => removeDemo(demo));
    writeFileSync(join(demo.bin, "demo-tool.mjs"), "process.exit(1)");
    expect(() => checkTools(demo, demo.env)).toThrow('The demo did not start, because "claude"');
  });

  it("finds the access file of the display although the home folder is another one", () => {
    const places = placesOf(home);
    const of = (base: object) => (environmentOf(base, places, "linux") as Record<string, string | undefined>).XAUTHORITY;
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

  it("ends every process before it removes the folder when it is interrupted", async ({ onTestFinished }) => {
    const note = join(home, "note");
    const task = `const fs = require("node:fs");
      process.on("SIGTERM", () => {});
      setInterval(() => {
        fs.mkdirSync(process.env.WHIPSTER_DEMO + "/late", { recursive: true });
        fs.writeFileSync(process.argv[1], String(process.pid));
      }, 20);`;
    const program = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(task)}, process.argv[1]], { detached: true, stdio: "ignore" });
      setInterval(() => {}, 1000);`;
    const runner = join(home, "runner.mjs");
    writeFileSync(runner, `import { existsSync, readFileSync } from "node:fs";
      import { runInDemo } from ${JSON.stringify(pathToFileURL(resolve("scripts/demo-home.mjs")).href)};
      const note = ${JSON.stringify(note)};
      const timer = setInterval(() => {
        if (existsSync(note) && readFileSync(note, "utf8") !== "") {
          clearInterval(timer);
          process.emit("SIGINT");
        }
      }, 50);
      process.exitCode = await runInDemo(process.execPath, ["-e", ${JSON.stringify(program)}, note]);`);
    const child = spawn(process.execPath, [runner], { env: { ...process.env, TMPDIR: home, TEMP: home, TMP: home }, stdio: "inherit" });
    const [code] = await once(child, "close");
    const pid = Number(readFileSync(note, "utf8"));
    onTestFinished(() => {
      if (isRunning(pid)) {
        process.kill(pid, "SIGKILL");
      }
    });
    expect(isRunning(pid)).toBe(false);
    expect(code).toBe(1);
    expect(readdirSync(home).toSorted()).toEqual(["note", "runner.mjs"]);
  });
});

describe("the processes of the demo", () => {
  const item = (pid: number, parent: number, started: number, isMarked = false) => ({ pid, parent, started, isMarked });
  const idsOf = (processes: ReturnType<typeof item>[], known: Map<number, number>) => familyOf(processes, known).map(({ pid }) => pid).toSorted((a, b) => a - b);

  it("finds marked processes and what an ended program started, with all descendants", () => {
    const processes = [item(30, 20, 120), item(20, 10, 110), item(40, 1, 130), item(50, 1, 90, true), item(51, 50, 95)];
    expect(idsOf(processes, new Map([[10, 100]]))).toEqual([20, 30, 50, 51]);
  });

  it("still finds a child after the process between has ended", () => {
    const known = new Map([[10, 100]]);
    expect(idsOf([item(20, 10, 110), item(30, 20, 120)], known)).toEqual([20, 30]);
    expect(idsOf([item(31, 30, 130)], known)).toEqual([31]);
  });

  it("leaves processes alone that only share a number with the demo", () => {
    const processes = [item(10, 1, 200), item(11, 10, 210), item(21, 20, 50)];
    expect(idsOf(processes, new Map([[10, 100], [20, 110]]))).toEqual([]);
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

describe("the whole demo", () => {
  it("goes as planned and leaves the repository and npm settings of the user alone", { timeout: 180_000 }, async () => {
    const own = join(home, "own");
    mkdirSync(own);
    gitIn(own, ["init", "-q"]);
    const settings = join(home, "npmrc");
    writeFileSync(settings, "script-shell=missing-shell\n");
    const base = { ...process.env, GIT_DIR: join(own, ".git"), GIT_WORK_TREE: own, NPM_CONFIG_USERCONFIG: settings };
    const file = join(home, "report.json");
    expect(await runInDemo(process.execPath, [resolve("electron/test-demo.ts"), file, String(PACE)], { base, pace: PACE })).toBe(0);

    const report: Report = JSON.parse(readFileSync(file, "utf8"));
    expect(report.connected).toEqual(["claude", "codex", "grok"]);
    expect(report.problems).toEqual([]);
    expect(report.sources).toEqual(["codex", "grok"]);
    expect(report.seen[0]).toBe("npm install express");
    expect(report.seen[1]).toBe("claude-desktop waiting, codex working, grok working");
    expect(report.seen[2]).toContain('Check "npm test", attempt 1: passed');
    expect(report.files).toEqual(Object.assign({}, ...Object.values(TASKS).map(({ files }) => files)));
    expect(readdirSync(own)).toEqual([".git"]);
    expect(gitIn(own, ["count-objects"])).toMatch(/^0 objects/u);
  });
});

describe("a session of the demo", () => {
  const consent = { tool_name: "Bash", tool_input: { command: "npm install" } };

  const open = (limitMs?: number) => {
    mkdirSync(join(home, "projects", "coffee-shop"), { recursive: true });
    const env = { ...process.env, WHIPSTER_RUN: "", GROK_SESSION_ID: "", WHIPSTER_HOME: home };
    return openSession("shop", { env, projects: join(home, "projects") }, limitMs);
  };

  const silentApp = async (onTestFinished: (end: () => void) => void) => {
    const calls = { opened: 0, ended: 0 };
    const server = createServer((request, response) => {
      request.resume();
      calls.opened += 1;
      response.on("close", () => {
        calls.ended += 1;
      });
    });
    onTestFinished(() => {
      server.close();
      server.closeAllConnections();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    writeFileSync(join(home, "bridge.json"), JSON.stringify({ port: (server.address() as AddressInfo).port, token: "demo" }));
    return calls;
  };

  it("ends its hooks when it is closed, also one that waits for a consent", async ({ onTestFinished }) => {
    const calls = await silentApp(onTestFinished);
    const shop = open();
    onTestFinished(() => shop.close());
    const closing = vi.waitFor(() => expect(calls.opened).toBe(1), PATIENCE).then(() => shop.close());
    await Promise.all([expect(shop.hook("PermissionRequest", consent)).rejects.toThrow("session of the demo ended"), closing]);
    await vi.waitFor(() => expect(calls.ended).toBe(1), { timeout: 5000 });
  });

  it("gives up on a hook that does not answer and ends it", { timeout: 20_000 }, async ({ onTestFinished }) => {
    const calls = await silentApp(onTestFinished);
    const shop = open(3000);
    onTestFinished(() => shop.close());
    await expect(shop.hook("PermissionRequest", consent)).rejects.toThrow("no answer in 3000 ms");
    expect(calls.opened).toBe(1);
    await vi.waitFor(() => expect(calls.ended).toBe(1), { timeout: 5000 });
  });

  it("refuses calls after it has ended", { timeout: 20_000 }, async () => {
    const shop = open();
    await shop.close();
    await expect(shop.hook("UserPromptSubmit", { prompt: "x" })).rejects.toThrow("session of the demo ended");
    await expect(shop.call("send_task", {})).rejects.toThrow("session of the demo ended");
  });

  it("ends the waiting calls when it is closed", async () => {
    const shop = open();
    const call = shop.hook("UserPromptSubmit", { prompt: "x" });
    await Promise.all([expect(call).rejects.toThrow("session of the demo ended"), shop.close()]);
  });
});

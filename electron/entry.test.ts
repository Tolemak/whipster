import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { build } from "vite";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import config from "../vite.electron.config.ts";
import { makeHome, removeHome } from "./test-home.ts";

const events = vi.hoisted((): string[] => []);
const lock = vi.hoisted(() => ({ isHeld: false }));

vi.mock("electron", () => ({
  app: {
    getAppPath: () => process.cwd(),
    getPreferredSystemLanguages: () => [],
    on: () => {},
    quit: () => events.push("quit"),
    requestSingleInstanceLock: () => {
      events.push("lock");
      return lock.isHeld;
    },
  },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: { isSupported: () => false },
  dialog: {},
  ipcMain: {},
  Menu: {},
  nativeImage: {},
  shell: {},
  Tray: {},
}));

const TASKS = JSON.stringify({
  last: 1,
  tasks: [{ id: "1", from: "claude-desktop:1", fromSource: "claude-desktop", to: "background:1", toSource: "codex", state: "working", background: true, sentAt: 1, startedAt: 1 }],
});
let home: string;

const contents = () => readdirSync(home).map((name) => [name, readFileSync(join(home, name), "utf8")]);

async function startBuiltEntry(): Promise<void> {
  const lib = config({ command: "build", mode: "production" }).build?.lib;
  const entry = lib ? String(lib.entry) : "";
  await import(/* @vite-ignore */ `../${entry}`);
  await sleep(50);
}

beforeEach(() => {
  home = makeHome("entry");
  events.length = 0;
  vi.resetModules();
  vi.stubEnv("WHIPSTER_HOME", home);
  vi.stubEnv("WHIPSTER_PERSON", home);
  writeFileSync(join(home, "tasks.json"), TASKS);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.doUnmock("./main.ts");
  await removeHome(home);
});

it.each([
  { name: "with a window", args: [], lines: 0 },
  { name: "without a window", args: ["--headless"], lines: 1 },
])("a second start $name leaves the state of the running Whipster as it is", async ({ args, lines }) => {
  lock.isHeld = false;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  process.argv.push(...args);
  onTestFinished(() => {
    process.argv.length -= args.length;
  });
  await startBuiltEntry();
  expect(contents()).toEqual([["tasks.json", TASKS]]);
  expect(events).toEqual(["lock", "quit"]);
  expect(log).toHaveBeenCalledTimes(lines);
});

it("is built so that no other file waits for the entry, which waits for them", async () => {
  const built = await build({ configFile: "vite.electron.config.ts", logLevel: "silent", build: { write: false } });
  const chunks = [built].flat().flatMap((result) => ("output" in result ? result.output : [])).filter((item) => item.type === "chunk");
  expect(chunks.filter(({ isEntry }) => isEntry).map(({ fileName }) => fileName)).toEqual(["main.js"]);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.filter(({ imports }) => imports.includes("main.js"))).toEqual([]);
});

it("loads the app only after it holds the lock", async () => {
  lock.isHeld = true;
  vi.doMock("./main.ts", () => {
    events.push("app");
    return {};
  });
  await startBuiltEntry();
  expect(events).toEqual(["lock", "app"]);
});

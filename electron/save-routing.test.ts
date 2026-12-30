import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { Reading } from "../src/core/limits.ts";
import { Router } from "../src/core/router.ts";
import type { Job } from "../src/core/runners.ts";
import type { AppState } from "../src/core/types.ts";
import { connect } from "./integrations.ts";
import { makeHome, removeHome } from "./test-home.ts";

const handlers = vi.hoisted(() => new Map<string, (event: unknown, value?: unknown) => unknown>());
const jobs = vi.hoisted((): Job[] => []);

vi.mock("electron", () => ({
  app: {
    getAppPath: () => process.cwd(),
    getPreferredSystemLanguages: () => [],
    on: () => {},
    setAppUserModelId: () => {},
    whenReady: () => Promise.resolve(),
  },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: { isSupported: () => false },
  dialog: {},
  ipcMain: { on: () => {}, handle: (name: string, handler: (event: unknown, value?: unknown) => unknown) => handlers.set(name, handler) },
  Menu: {},
  nativeImage: {},
  powerMonitor: { on: () => {} },
  shell: {},
  Tray: {},
}));
vi.mock("./server.ts", async (importOriginal) => ({ ...(await importOriginal<typeof import("./server.ts")>()), listen: () => Promise.resolve(0) }));
vi.mock("./shell-path.ts", () => ({ loginPath: () => Promise.resolve(null) }));
vi.mock("./jobs.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./jobs.ts")>()),
  startJob: (job: Job) => {
    jobs.push(job);
    return () => {};
  },
}));
vi.mock("./usage.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./usage.ts")>()),
  readCodexLimit: (): Promise<Reading> => {
    const at = Date.now();
    const windows = [{ label: "session", remaining: 5, resetsAt: at + 3_600_000 }, { label: "week", remaining: 80, resetsAt: at + 7_200_000 }];
    return Promise.resolve({ remaining: 5, at, windows });
  },
}));

it("gives an agent that new router settings let in to the task in the queue, not to one saved for later", async ({ onTestFinished }) => {
  const home = makeHome("save-routing");
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.argv.pop();
    await removeHome(home);
  });
  vi.stubEnv("WHIPSTER_HOME", home);
  vi.stubEnv("WHIPSTER_PERSON", home);
  vi.stubGlobal("setInterval", () => 0);
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  vi.spyOn(process, "on").mockReturnThis();
  vi.spyOn(console, "log").mockImplementation(() => {});
  process.argv.push("--headless");
  const resumed = vi.spyOn(Router.prototype, "resume");
  connect("codex", { home, data: home, bridge: join(process.cwd(), "bridge") });
  const routing = {
    active: "f",
    reserve: 10,
    expiringHours: 12,
    flows: [{ id: "f", main: "claude-desktop", pools: [{ id: "p", name: "code", providers: ["codex"], ask: false, background: true }] }],
  };
  writeFileSync(join(home, "config.json"), JSON.stringify({ routing }));
  const now = Date.now();
  const task = { from: "claude-desktop:1", fromSource: "claude-desktop", toSource: "codex", flow: "f", pool: "p", kind: "code", state: "queued", background: true, cwd: home, realCwd: home, sentAt: now };
  const waiting = { ...task, id: "2", brief: "Waits", waitSince: now - 1000, waitUntil: now + 3_600_000 };
  writeFileSync(join(home, "tasks.json"), JSON.stringify({ last: 2, tasks: [waiting], backlog: [{ ...task, id: "1", brief: "Saved", savedAt: now }] }));

  await import("./main.ts");
  await vi.waitFor(() => expect(resumed).toHaveBeenCalledTimes(1));
  const state = () => handlers.get("get-state")?.({}) as AppState;
  expect([jobs, state().backlog.map(({ hold }) => hold)]).toEqual([[], [{ kind: "limit" }]]);
  handlers.get("save-routing")?.({}, { ...routing, reserve: 0 });
  expect(jobs.map(({ id }) => id)).toEqual(["2"]);
  expect(state().backlog.map(({ id, hold }) => [id, hold])).toEqual([["1", { kind: "busy" }]]);
});

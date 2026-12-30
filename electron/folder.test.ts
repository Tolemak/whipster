import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseRouting } from "../src/core/flow.ts";
import { currentLimits } from "../src/core/limits.ts";
import { Router, type RouterOptions } from "../src/core/router.ts";
import { parseSettings } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import { createBridgeServer, listen } from "./server.ts";
import { makeHome, removeHome } from "./test-home.ts";
import { SessionWindows, type Run } from "./windows.ts";
import { repoOfWorktree } from "./worktree.ts";

const TOKEN = "test-token";
const PROCESSES = [
  "3 1 Claude.exe",
  "5 3 @123 claude.exe",
  "10 5 node.exe",
  "11 5 node.exe",
  "6 3 @124 claude.exe",
  "20 6 node.exe",
].join("\r\n");
const MOVED = { session: "moved", hook: 10, bridge: 11 };
const NEIGHBOUR = { session: "neighbour", hook: 20 };

describe("the folder of a task from a session that moved into a worktree", () => {
  const launch = vi.fn<RouterOptions["launch"]>(() => () => {});
  const listProcesses = vi.fn<Run>();
  let home: string;
  let projects: string;
  let menu: string;
  let tree: string;
  let server: Server;
  let router: Router;
  let port: number;

  function addWorktree(repo: string, folder: string): void {
    const entry = join(repo, ".git", "worktrees", "fix");
    mkdirSync(entry, { recursive: true });
    mkdirSync(join(folder, "src"), { recursive: true });
    writeFileSync(join(folder, ".git"), `gitdir: ${entry}\n`);
    writeFileSync(join(entry, "gitdir"), `${join(folder, ".git")}\n`);
  }

  async function post(path: string, body: object): Promise<unknown> {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "x-entrypoint": "claude-desktop" },
      body: JSON.stringify(body),
    });
    return JSON.parse((await response.text()) || "null");
  }

  const prompt = ({ session, hook }: { session: string; hook: number }, cwd: string) =>
    post("/hook/claude", { hook_event_name: "UserPromptSubmit", session_id: session, pid: hook, cwd });
  const send = (args: object = {}) =>
    post("/router/claude", { tool: "send_task", pid: MOVED.bridge, cwd: projects, args: { kind: "code", task: "Fix the cart", ...args } });
  const folders = () => launch.mock.calls.map(([job]) => job.cwd);

  beforeEach(async () => {
    home = makeHome("folder");
    projects = join(home, "projects");
    menu = join(projects, "menu");
    tree = join(home, "trees", "shop-fix");
    mkdirSync(menu, { recursive: true });
    addWorktree(join(projects, "shop"), tree);
    launch.mockClear();
    listProcesses.mockReset().mockResolvedValue(PROCESSES);
    await startBridge();
    await prompt(MOVED, projects);
    await prompt(MOVED, tree);
    await prompt(NEIGHBOUR, menu);
  });

  async function startBridge(): Promise<void> {
    const windows = new SessionWindows("win32", listProcesses, () => true);
    const supervisor = new Supervisor({
      settings: () => parseSettings({ folders: [projects] }),
      onChange: () => {},
      onCount: () => {},
      now: Date.now,
      waitMs: 5000,
    });
    router = new Router({
      routing: () =>
        parseRouting({
          active: "f",
          flows: [{ id: "f", main: "claude-desktop", pools: [{ id: "p", name: "code", providers: ["codex"], ask: false, background: true }] }],
        }),
      limits: () => currentLimits({}, {}, 0),
      sessions: () => supervisor.snapshot().sessions,
      inScope: (session) => supervisor.inScope(session),
      repoOf: repoOfWorktree,
      findCommit: (_folder, commit) => Promise.resolve(commit),
      realPath: (path) => {
        try {
          return realpathSync.native(path);
        } catch {
          return null;
        }
      },
      confirm: () => Promise.resolve("allow"),
      isKnownCheck: () => true,
      rememberCheck: () => {},
      readChange: () => Promise.resolve({ seal: "", text: "" }),
      settle: () => Promise.resolve(""),
      now: Date.now,
      onChange: () => {},
      canLaunch: () => true,
      launch,
      waitMs: () => 5000,
    });
    server = createBridgeServer({ bindings: join(home, "sessions.json"), supervisor, windows, router, token: TOKEN, bridgeHash: "", onTurnEnd: () => {} });
    port = await listen(server);
  }

  async function closeBridge(): Promise<void> {
    const closed = new Promise((resolve) => {
      server.close(resolve);
    });
    server.closeAllConnections();
    await closed;
  }

  afterEach(async () => {
    await closeBridge();
    await removeHome(home);
  });

  it.each(["single", "same folder", "ambiguous", "ended", "background", "damaged"])("reconnects safely after restart: %s", async (scenario) => {
    if (scenario === "single") {
      await post("/hook/claude", { hook_event_name: "SessionEnd", session_id: NEIGHBOUR.session });
    } else {
      await prompt(MOVED, projects);
      await prompt(scenario === "ambiguous" ? { session: "shared", hook: 10 } : NEIGHBOUR, projects);
    }
    await closeBridge();
    const path = join(home, "sessions.json");
    expect(readFileSync(path, "utf8")).toContain("claude-desktop:moved");
    if (scenario === "damaged") {
      writeFileSync(path, "{");
    }
    if (scenario === "ended") {
      listProcesses.mockResolvedValue(PROCESSES.replace("123", "999"));
    }
    await startBridge();
    const allowed = ["single", "same folder", "background"].includes(scenario);
    const extra = scenario === "background" ? { run: "expired" } : {};
    const reply = await post("/router/claude", { pid: 11, cwd: projects, tool: "send_task", args: { kind: "code", task: "Fix" }, ...extra });
    const launched = allowed && scenario !== "background";
    expect(reply).toMatchObject({ error: !launched });
    expect(folders()).toEqual(launched ? [scenario === "single" ? tree : projects] : []);
    expect(router.saved()).toMatchObject({ tasks: launched ? [{ from: "claude-desktop:moved" }] : [] });
  });

  it.each([
    ["UserPromptSubmit", ""],
    ["PreToolUse", "Agent"],
    ["PostToolUse", "TaskCreate"],
  ])("recognizes the caller after %s following a restart with two sessions in the same folder", async (event, tool) => {
    await prompt(MOVED, projects);
    await prompt(NEIGHBOUR, projects);
    await closeBridge();
    writeFileSync(join(home, "sessions.json"), "{}");
    await startBridge();

    const refused = {
      error: true,
      text: expect.stringContaining("Whipster cannot tell which session this is. Send one more message in this session. If that doesn't help, connect the tool in Whipster and start a new session."),
    };
    expect(await send()).toMatchObject(refused);
    await prompt(NEIGHBOUR, projects);
    expect(await send()).toMatchObject(refused);
    expect(folders()).toEqual([]);

    await post("/hook/claude", { hook_event_name: event, tool_name: tool, session_id: MOVED.session, pid: MOVED.hook, cwd: projects });
    expect(await send()).toMatchObject({ error: false });
    expect(folders()).toEqual([projects]);
    expect(router.saved()).toMatchObject({ tasks: [{ from: `claude-desktop:${MOVED.session}` }] });
  });

  it("is that worktree when no folder is given, even while another session works in a project of the opening folder", async () => {
    expect(await send()).toMatchObject({ error: false });
    expect(folders()).toEqual([tree]);
  });

  it("follows the session into a subfolder of the worktree and back to a project", async () => {
    await prompt(MOVED, join(tree, "src"));
    expect(await send()).toMatchObject({ error: false });
    await prompt(MOVED, join(projects, "shop"));
    expect(await send()).toMatchObject({ error: false });
    expect(folders()).toEqual([join(tree, "src"), join(projects, "shop")]);
  });

  it("is another project only when the task names it", async () => {
    expect(await send({ folder: menu })).toMatchObject({ error: false });
    expect(await send({ folder: tree })).toMatchObject({ error: false });
    expect(folders()).toEqual([menu, tree]);
  });

  it("can still name the folder it was opened in after it moved into a worktree of a repository elsewhere", async () => {
    const elsewhere = join(projects, "trees", "shop-fix");
    addWorktree(join(projects, "shop"), elsewhere);
    const opened = join(menu, "api");
    mkdirSync(opened, { recursive: true });
    await prompt(MOVED, elsewhere);
    const sendFrom = (folder?: string) =>
      post("/router/claude", { tool: "send_task", pid: MOVED.bridge, cwd: menu, args: { kind: "code", task: "Fix it", ...(folder === undefined ? {} : { folder }) } });
    expect(await sendFrom()).toMatchObject({ error: false });
    expect(await sendFrom(menu)).toMatchObject({ error: false });
    expect(await sendFrom(opened)).toMatchObject({ error: false });
    expect(folders()).toEqual([elsewhere, menu]);
    const refused = { error: true, text: expect.stringContaining("Give the full path") };
    expect(await sendFrom(join(projects, "shop"))).toMatchObject(refused);
    expect(await sendFrom(projects)).toMatchObject(refused);
    expect(await sendFrom(join(home, "trees"))).toMatchObject(refused);
    expect(folders()).toHaveLength(2);
  });

  describe("when a request names another folder than the one the session was opened in", () => {
    const REFUSED = { error: true, text: expect.stringContaining("Give the full path") };
    let bank: string;
    const sendAs = (cwd: string, folder: string) =>
      post("/router/claude", { tool: "send_task", pid: NEIGHBOUR.hook, cwd, args: { kind: "code", task: "Fix it", folder } });

    beforeEach(() => {
      bank = join(projects, "bank");
      mkdirSync(bank);
    });

    it("stays with the first verified one after the session moved into a worktree from elsewhere", async () => {
      const elsewhere = join(projects, "trees", "shop-fix");
      addWorktree(join(projects, "shop"), elsewhere);
      await prompt(NEIGHBOUR, elsewhere);
      expect(await sendAs(bank, bank)).toMatchObject(REFUSED);
      expect(await sendAs(menu, menu)).toMatchObject({ error: false });
      expect(await sendAs(bank, bank)).toMatchObject(REFUSED);
      expect(await sendAs(projects, bank)).toMatchObject(REFUSED);
      expect(folders()).toEqual([menu]);
    });

    it("does not widen the folder of a session that did not move", async () => {
      expect(await sendAs(menu, menu)).toMatchObject({ error: false });
      expect(await sendAs(projects, bank)).toMatchObject(REFUSED);
      expect(folders()).toEqual([menu]);
    });

    it("does not trust a link that leads out of it", async () => {
      const elsewhere = join(projects, "trees", "shop-fix");
      addWorktree(join(projects, "shop"), elsewhere);
      const link = join(menu, "link");
      symlinkSync(bank, link, "junction");
      await prompt(NEIGHBOUR, elsewhere);
      expect(await sendAs(link, link)).toMatchObject(REFUSED);
      expect(folders()).toEqual([]);
    });
  });

  it("is refused, and no agent starts, when the worktree belongs to a repository outside the opening folder", async () => {
    const foreign = join(home, "trees", "bank-fix");
    addWorktree(join(home, "elsewhere", "bank"), foreign);
    expect(await send({ folder: foreign })).toMatchObject({ error: true, text: expect.stringContaining("or of a Git worktree of a repository there") });
    await prompt(MOVED, foreign);
    expect(await send()).toMatchObject({ error: true, text: expect.stringContaining("not part of the active flow") });
    expect(await send({ folder: menu })).toMatchObject({ error: true, text: expect.stringContaining("not part of the active flow") });
    expect(folders()).toEqual([]);
  });

  it("is refused, and no agent starts, when the calling process cannot be found while both sessions are known", async () => {
    listProcesses.mockRejectedValue(new Error("timed out"));
    expect(await send()).toMatchObject({ error: true, text: expect.stringContaining("cannot tell which session") });
    expect(folders()).toEqual([]);
  });

  it.each([
    ["empty", ""],
    ["without the calling process", "3 1 Claude.exe\r\n5 3 @123 claude.exe"],
  ])("is refused, and no agent starts, when the process list is %s and one session with an unknown process is near", async (_name, output) => {
    listProcesses.mockResolvedValue(output);
    await prompt({ session: "late", hook: 30 }, projects);
    expect(await send()).toMatchObject({ error: true, text: expect.stringContaining("cannot tell which session") });
    expect(folders()).toEqual([]);
  });

  it("is refused, and no agent starts, when the calling process cannot be found and a neighbour has an unknown process", async () => {
    listProcesses.mockRejectedValue(new Error("timed out"));
    await prompt({ session: "late", hook: 30 }, menu);
    expect(await send()).toMatchObject({ error: true, text: expect.stringContaining("cannot tell which session") });
    expect(folders()).toEqual([]);
  });
});

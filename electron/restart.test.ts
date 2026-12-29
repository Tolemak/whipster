import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { expect, it, vi } from "vitest";
import type { Router } from "../src/core/router.ts";
import { parseSettings } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import { createBridgeServer } from "./server.ts";
import { makeHome, removeHome } from "./test-home.ts";
import { SessionWindows, type Run } from "./windows.ts";

const processes = "10 5 node.exe\n5 3 @123 claude.exe\n3 1 Claude.exe";
const id = "claude-other:old";

function restart(home: string, run: Run = () => Promise.resolve(processes)) {
  const bindings = join(home, "sessions.json");
  const windows = new SessionWindows("win32", run, () => true);
  const supervisor = new Supervisor({
    settings: () => parseSettings({ folders: [home] }),
    onChange: () => {}, onCount: () => {}, now: Date.now, waitMs: 5000,
  });
  const drop = vi.fn<Router["drop"]>();
  const router = { drop, renew: vi.fn<Router["renew"]>(), call: (() => ({ text: "", error: false })) } as unknown as Router;
  const server = createBridgeServer({ bindings, supervisor, windows, router, token: "test", bridgeHash: "", onTurnEnd: () => {} });
  function post(session: string, disconnect = false) {
    const body = session ? { hook_event_name: "UserPromptSubmit", session_id: session } : { tool: "list_agents" };
    const request = Object.assign(Readable.from([Buffer.from(JSON.stringify({ ...body, pid: 10, cwd: home }))]), {
      headers: { authorization: "Bearer test" }, method: "POST", url: session ? "/hook/claude" : "/router/claude",
    });
    return new Promise<number>((resolve) => {
      const response = Object.assign(new EventEmitter(), { writeHead: (status: number) => ({ end: () => resolve(status) }) });
      server.emit("request", request, response);
      if (disconnect) {
        response.emit("close");
        setImmediate(() => request.destroy());
      }
    });
  }
  return { post, windows, supervisor, drop, bindings };
}

async function savedHome() {
  const home = makeHome("restart");
  const first = restart(home);
  expect(await first.post("old")).toBe(200);
  expect(readFileSync(first.bindings, "utf8")).toContain(id);
  return home;
}

it("skips stale bindings after a missed SessionEnd", async ({ onTestFinished }) => {
  const home = await savedHome();
  onTestFinished(() => removeHome(home));
  writeFileSync(join(home, "bridge.json"), "{");
  const input = join(home, "input");
  writeFileSync(input, JSON.stringify({ hook_event_name: "SessionEnd", session_id: "old" }));
  const fd = openSync(input, "r");
  try {
    execFileSync(process.execPath, ["bridge/whipster-hook.mjs", "claude"], {
      env: { ...process.env, WHIPSTER_HOME: home, CLAUDE_PID: "5", WHIPSTER_RUN: "", GROK_SESSION_ID: "" },
      stdio: [fd, "ignore", "inherit"],
    });
  } finally {
    closeSync(fd);
  }
  const next = restart(home);
  expect(await next.post("")).toBe(200);
  expect(next.windows.isTracked(id)).toBe(false);
  expect(next.supervisor.opening(id)).toBeUndefined();
});

it("rejects a miss during process verification", async ({ onTestFinished }) => {
  const home = await savedHome();
  onTestFinished(() => removeHome(home));
  const next = restart(home, () => {
    writeFileSync(join(home, "sessions.missed"), "5");
    return Promise.resolve(processes);
  });
  expect(await next.post("")).toBe(200);
  expect(next.windows.isTracked(id)).toBe(false);
  expect(next.supervisor.opening(id)).toBeUndefined();
});

it("applies a disconnected hook after slow restoration", async ({ onTestFinished }) => {
  const home = await savedHome();
  onTestFinished(() => removeHome(home));
  const run = vi.fn<Run>().mockResolvedValue(processes);
  run.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(processes), 50)));
  const next = restart(home, run);
  expect(await next.post("new", true)).toBe(200);
  expect(next.windows.isTracked("claude-other:new")).toBe(true);
});

it.each([false, true])("keeps a restored session only after its own hook: %s", async (confirmed) => {
  const home = await savedHome();
  try {
    const next = restart(home);
    expect(await next.post("")).toBe(200);
    expect(next.windows.isTracked(id)).toBe(true);
    if (confirmed) {
      await next.post("old");
    }
    expect(await next.post("new")).toBe(200);
    expect(readFileSync(next.bindings, "utf8").includes(id)).toBe(confirmed);
    expect(next.windows.isTracked(id)).toBe(confirmed);
    expect(next.supervisor.opening(id) != null).toBe(confirmed);
    expect(next.drop).not.toHaveBeenCalled();
  } finally {
    await removeHome(home);
  }
});

it("restores the parent window on Windows", async () => {
  const run = vi.fn<Run>().mockResolvedValue(processes);
  const windows = new SessionWindows("win32", run, () => true);
  await windows.restore([{ id, pid: 5, birth: "123" }]);
  await windows.show(id);
  expect(run.mock.calls[1]?.[1].at(-1)).toContain("$ids = 5,3\n");
});

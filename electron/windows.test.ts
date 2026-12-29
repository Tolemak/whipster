import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { ROUTER_PROGRAM } from "./server.ts";
import { run, SessionWindows, type Run } from "./windows.ts";

const WINDOWS = "10 5 node.exe\r\n5 3 claude.exe\r\n3 2 Claude.exe\r\n2 1 explorer.exe\r\n";
const MAC = "  10   5 node\n   5   3 /bin/zsh\n   3   1 /Applications/My Term.app/Contents/MacOS/term\n";

describe("SessionWindows", () => {
  it("raises the window that owns a session on Windows", async () => {
    const runner = vi.fn<Run>().mockResolvedValueOnce(WINDOWS).mockResolvedValueOnce("True\r\n");
    const windows = new SessionWindows("win32", runner);
    await windows.remember("a", 10);
    await windows.remember("a", 10);
    await expect(windows.show("a")).resolves.toBe(true);
    expect(runner).toHaveBeenCalledTimes(2);
    expect(runner.mock.calls[1]?.[1].at(-1)).toContain("$ids = 10,5,3\n");
  });

  it("reports a session without a visible window", async () => {
    const runner = vi.fn<Run>().mockResolvedValueOnce(WINDOWS).mockResolvedValueOnce("");
    const windows = new SessionWindows("win32", runner);
    await windows.remember("a", 10);
    await expect(windows.show("a")).resolves.toBe(false);
    await expect(windows.show("unknown")).resolves.toBe(false);
  });

  it("opens the owning app on macOS and gives up on Linux", async () => {
    const runner = vi.fn<Run>().mockResolvedValue(MAC);
    const mac = new SessionWindows("darwin", runner);
    await mac.remember("a", 10);
    await expect(mac.show("a")).resolves.toBe(true);
    expect(runner).toHaveBeenLastCalledWith("open", ["/Applications/My Term.app"]);
    const linux = new SessionWindows("linux", runner);
    await linux.remember("a", 10);
    await expect(linux.show("a")).resolves.toBe(false);
  });

  it("ignores bad process ids and retries after a failure", async () => {
    const runner = vi.fn<Run>().mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce(WINDOWS);
    const windows = new SessionWindows("win32", runner);
    await windows.remember("a", Number.NaN);
    expect(runner).not.toHaveBeenCalled();
    await windows.remember("a", 10);
    await windows.remember("a", 10);
    expect(runner).toHaveBeenCalledTimes(2);
    runner.mockRejectedValueOnce(new Error("x"));
    await expect(windows.show("a")).resolves.toBe(false);
  });

  it("finds the session that shares the closest process", async () => {
    const tree = "10 5 node\n11 5 node\n5 3 claude\n20 6 node\n6 3 claude\n3 1 app\n";
    const windows = new SessionWindows("linux", vi.fn<Run>().mockResolvedValue(tree));
    await Promise.all([windows.remember("a", 5), windows.remember("a", 5), windows.remember("b", 6)]);
    await expect(windows.match(11, ["a", "b"])).resolves.toEqual(["a"]);
    await expect(windows.match(3, ["a", "b"])).resolves.toEqual(["a", "b"]);
    await expect(windows.match(99, ["a", "b"])).resolves.toBeNull();
  });

  it.each([
    ["is empty", ""],
    ["lacks the asked process", "5 3 claude.exe\r\n"],
  ])("does not know the caller when the process list %s, and finds it once a full list arrives", async (_name, output) => {
    const full = "10 5 node.exe\r\n5 3 claude.exe\r\n";
    const runner = vi.fn<Run>().mockResolvedValueOnce(full).mockResolvedValueOnce(output).mockResolvedValue(full);
    const windows = new SessionWindows("win32", runner, () => true);
    await windows.remember("claude-desktop:s", 5);
    await expect(windows.match(10, ["claude-desktop:s"])).resolves.toBeNull();
    await expect(windows.match(10, ["claude-desktop:s"])).resolves.toEqual(["claude-desktop:s"]);
  });

  it("matches a session only through its own agent, never through the app that hosts several", async () => {
    const tree = "10 5 node.exe\r\n5 3 claude.exe\r\n20 7 node.exe\r\n7 3 claude.exe\r\n30 4 node.exe\r\n3 2 Claude.exe\r\n2 1 Claude.exe\r\n";
    const running = new Set([5, 6, 7]);
    const windows = new SessionWindows("win32", vi.fn<Run>().mockResolvedValue(tree), (pid) => running.has(pid));
    await Promise.all([windows.remember("claude-desktop:away", 5), windows.remember("claude-desktop:release", 6)]);
    const ids = ["claude-desktop:away", "claude-desktop:release"];
    await expect(windows.match(10, ids)).resolves.toEqual(["claude-desktop:away"]);
    await expect(windows.match(20, ids)).resolves.toEqual([]);
    await expect(windows.match(30, ids)).resolves.toEqual([]);
    expect(ids.map((id) => windows.isTracked(id))).toEqual([true, false]);
    running.delete(5);
    expect(windows.isTracked("claude-desktop:away")).toBe(false);
  });

  it("matches a session only while its process has the same start time", async () => {
    const list = (birth: string) => `10 5 node.exe\n5 3 ${birth}claude.exe\n`;
    const runner = vi.fn<Run>().mockResolvedValue(list("@123 "));
    const windows = new SessionWindows("win32", runner, () => true);
    const id = "claude-desktop:s";
    await windows.restore([{ id, pid: 5, birth: "123" }]);
    await expect(windows.match(10, [id])).resolves.toEqual([id]);
    runner.mockResolvedValue(list(""));
    await expect(windows.match(10, [id])).resolves.toEqual([]);
    expect(windows.isTracked(id)).toBe(true);
    runner.mockResolvedValue(list("@456 "));
    await expect(windows.match(10, [id])).resolves.toEqual([]);
    expect(windows.isTracked(id)).toBe(false);
    expect(windows.isClosed(id)).toBe(true);
    await windows.remember(id, 10);
    await expect(windows.match(10, [id])).resolves.toEqual([id]);
    expect(windows.isTracked(id)).toBe(true);
  });

  it("reads the parents of the caller again on every match", async () => {
    const agents = "5 3 claude.exe\n7 3 claude.exe\n";
    const runner = vi.fn<Run>().mockResolvedValue(`10 5 node.exe\n${agents}`);
    const windows = new SessionWindows("win32", runner, () => true);
    const ids = ["claude-desktop:a", "claude-desktop:b"];
    await windows.remember("claude-desktop:a", 5);
    await windows.remember("claude-desktop:b", 7);
    await expect(windows.match(10, ids)).resolves.toEqual(["claude-desktop:a"]);
    runner.mockResolvedValue(`10 7 node.exe\n${agents}`);
    await expect(windows.match(10, ids)).resolves.toEqual(["claude-desktop:b"]);
  });

  it("notices that the agent behind a session has closed, not the shell that ran its hook", async () => {
    const running = new Set([7, 5, 3]);
    const first = "10 7 cmd.exe\n7 5 codex.exe\n5 3 claude.exe\n3 1 Claude.exe\n";
    const runner = vi.fn<Run>().mockResolvedValueOnce(first).mockResolvedValueOnce("11 8 cmd.exe\n8 3 codex.exe\n");
    const windows = new SessionWindows("win32", runner, (pid) => running.has(pid));
    await windows.remember("codex:s", 10);
    expect(windows.isClosed("codex:s")).toBe(false);
    expect(windows.isClosed("codex:unknown")).toBe(false);
    running.delete(7);
    expect(windows.isClosed("codex:s")).toBe(true);
    running.add(8);
    await windows.remember("codex:s", 11);
    expect(windows.isClosed("codex:s")).toBe(false);
  });

  it("keeps nothing about a forgotten session", async () => {
    const windows = new SessionWindows("win32", vi.fn<Run>().mockResolvedValue("5 3 claude.exe\n"), () => true);
    await windows.remember("claude-desktop:s", 5);
    expect(windows.isTracked("claude-desktop:s")).toBe(true);
    windows.forget("claude-desktop:s");
    expect(windows.isTracked("claude-desktop:s")).toBe(false);
  });

  it("follows a session that starts again while its old process still runs", async () => {
    const running = new Set([5, 6]);
    const runner = vi.fn<Run>().mockResolvedValue("5 3 claude.exe\n6 3 claude.exe\n");
    const windows = new SessionWindows("win32", runner, (pid) => running.has(pid));
    await windows.remember("claude-desktop:s", 5, true);
    await windows.remember("claude-desktop:s", 6, true);
    running.delete(5);
    expect(windows.isClosed("claude-desktop:s")).toBe(false);
    running.delete(6);
    expect(windows.isClosed("claude-desktop:s")).toBe(true);
  });

  it("tells whether a program runs under the agent of a session", async () => {
    const runner = vi.fn<Run>().mockResolvedValueOnce("5 3 claude.exe\n6 3 claude.exe\n");
    const windows = new SessionWindows("win32", runner, () => true);
    await windows.remember("claude-desktop:s", 5);
    runner.mockResolvedValueOnce("5 3 claude.exe --x\n7 5 cmd.exe /c node\n8 7 node.exe node C:/a/whipster-mcp.mjs claude\n");
    await expect(windows.hosts("claude-desktop:s", ROUTER_PROGRAM)).resolves.toBe(true);
    runner.mockResolvedValueOnce("5 3 claude.exe\n6 3 claude.exe\n8 6 node.exe node whipster-mcp.mjs claude\n9 5 bash.exe grep whipster-mcp.mjs claude.log\n");
    await expect(windows.hosts("claude-desktop:s", ROUTER_PROGRAM)).resolves.toBe(false);
    runner.mockRejectedValueOnce(new Error("x"));
    await expect(windows.hosts("claude-desktop:s", ROUTER_PROGRAM)).resolves.toBe(false);
    await expect(windows.hosts("claude-desktop:unknown", ROUTER_PROGRAM)).resolves.toBe(false);
  });

  it.each([["S", 700, true], ["S", 701, false], ["Z", 700, false]] as const)(
    "checks a Linux process in state %s started at %i before reconnecting",
    async (state, started, isTracked) => {
      const id = "codex:s";
      const pid = 5;
      const linux = (current: string, ticks: number) =>
        new SessionWindows("linux", vi.fn<Run>().mockResolvedValue("5 1 codex\n"), () => true, (path) =>
          path === "/proc/5/stat" ? `5 (co) dex) ${current} ${"0 ".repeat(18)}${ticks} 0` : "boot\n");
      const original = linux("S", 700);
      await original.remember(id, pid);
      expect(original.identity(id)).toEqual({ pid, birth: "boot:700" });
      const restarted = linux(state, started);
      await restarted.restore([{ id, pid, birth: "boot:700" }]);
      expect(restarted.isTracked(id)).toBe(isTracked);
    },
  );

  it("checks real processes", async ({ onTestFinished }) => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
    onTestFinished(() => {
      child.kill();
    });
    const pid = child.pid ?? 0;
    const windows = new SessionWindows("linux", vi.fn<Run>().mockResolvedValue(`${pid} 1 /usr/bin/claude\n`));
    await windows.remember("claude-cli:s", pid);
    expect(windows.isClosed("claude-cli:s")).toBe(false);
    const exited = once(child, "exit");
    child.kill();
    await exited;
    expect(windows.isClosed("claude-cli:s")).toBe(true);
  });

  it("runs real programs", async () => {
    await expect(run(process.execPath, ["-p", "1+1"])).resolves.toContain("2");
    await expect(run(process.execPath, ["-e", "process.exit(3)"])).rejects.toThrow("failed");
  });
});

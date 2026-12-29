import { readFileSync, symlinkSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { JobResult } from "../src/core/runners.ts";
import { commit, fakeCodex, git, GIT_TIMEOUT, home, JOB, perform, performOnWindows, setUpJobs, setUpLinks, shop, start } from "./test-jobs.ts";

vi.mock("node:child_process", async (importOriginal) => {
  const processes = await importOriginal<typeof import("node:child_process")>();
  return { ...processes, spawn: vi.fn<typeof processes.spawn>(processes.spawn) };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, opendir: vi.fn<typeof fs.opendir>(fs.opendir) };
});

setUpJobs();

describe("the processes of a stopped agent", () => {
  const stopped = async () => {
    fakeCodex(`
      import { spawn } from "node:child_process";
      import { writeFileSync } from "node:fs";
      const helper = 'process.on("SIGTERM", () => {}); require("fs").writeFileSync("ready", String(process.pid)); setTimeout(() => {}, 20000);';
      spawn(process.execPath, ["-e", helper], { stdio: "ignore" });
      setTimeout(() => {}, 20000);
    `);
    const finished = Promise.withResolvers<JobResult>();
    const stop = start({ ...JOB, cwd: shop }, { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 }, finished.resolve);
    const pid = await vi.waitFor(() => {
      const found = Number(readFileSync(join(shop, "ready"), "utf8"));
      expect(found).toBeGreaterThan(0);
      return found;
    }, 15_000);
    return { pid, stop, finished: finished.promise };
  };

  it("have all ended when the run ends, also a helper that ignores termination", async () => {
    const { pid, stop, finished } = await stopped();
    stop();
    expect(await finished).not.toHaveProperty("isAlive");
    expect(() => process.kill(pid, 0)).toThrow("ESRCH");
  });

  it("are reported when one is still alive", async () => {
    const { pid, stop, finished } = await stopped();
    const kill = process.kill.bind(process);
    const spy = vi.spyOn(process, "kill").mockImplementation((target, signal) => (signal === "SIGKILL" ? true : kill(target, signal)));
    stop();
    expect(await finished).toMatchObject({ failure: "agent", isAlive: true });
    spy.mockRestore();
    process.kill(pid, "SIGKILL");
  });
});

describe("symbolic links in the worktree of a job", GIT_TIMEOUT, () => {
  const check = "node --version";
  const { outside, linksAtRemoval, linking } = setUpLinks();

  it("leaves them to Git outside Windows, without a walk, and Git does not follow them", async () => {
    fakeCodex(linking(""));
    expect(await perform({ check })).toMatchObject({ failure: null, place: "" });
    expect(linksAtRemoval).toEqual([true]);
    expect(opendir).not.toHaveBeenCalled();
    expect(readFileSync(join(outside(), "photo.txt"), "utf8")).toBe("photo");
  });

  it("removes an unchanged worktree with a link that Git tracks, or puts the link back", async () => {
    symlinkSync("cart.txt", join(shop, "latest"));
    commit("link");
    fakeCodex(linking(""));
    expect(await performOnWindows({ check })).toMatchObject({ failure: null, place: "" });
    const locked = await new Promise<JobResult>((resolve) => {
      start({ ...JOB, cwd: shop, check }, { folder: join(home, "runs"), runners: {}, timeoutMs: 50_000, platform: "win32" }, resolve, (next) => {
        if (next !== "") {
          git("worktree", "lock", next);
        }
      });
    });
    expect(linksAtRemoval).toEqual([false, false]);
    expect(readFileSync(join(locked.place, "latest"), "utf8")).toBe("old");
    expect(readFileSync(join(locked.place, "node_modules", "deep", "linked", "photo.txt"), "utf8")).toBe("photo");
    expect(git("-C", locked.place, "status", "--porcelain")).toBe("");
    expect(git("-C", locked.place, "ls-files", "-t", "latest").trim()).toBe("H latest");
  });
});

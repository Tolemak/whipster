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

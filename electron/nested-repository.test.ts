import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { settleChange } from "./jobs.ts";
import { gitIn, removeNow } from "./test-home.ts";
import { commit, fakeCodex, git, GIT_TIMEOUT, home, LINK_TYPE, perform, setUpJobs, shop } from "./test-jobs.ts";

setUpJobs();

describe("a change with a repository inside", GIT_TIMEOUT, () => {
  const runs = () => join(home, "runs");
  const place = () => join(runs(), "copy");
  const settle = (verdict: "accept" | "reject", cwd = shop) => settleChange(runs(), cwd, place(), verdict);
  const patchIn = (message: string) => /git apply "(.+)"/u.exec(message)?.[1];

  function save(folder: string): void {
    gitIn(folder, ["add", "-A"]);
    gitIn(folder, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "own"]);
  }

  function nest(path: string, state: "empty" | "no commit" | "commit" | "staged"): string {
    const folder = join(place(), path);
    mkdirSync(folder, { recursive: true });
    gitIn(folder, ["init", "-q", "--template="]);
    if (state !== "empty") {
      writeFileSync(join(folder, "code.txt"), "own work");
    }
    if (state === "commit" || state === "staged") {
      save(folder);
    }
    if (state === "staged") {
      gitIn(place(), ["add", path]);
    }
    return folder;
  }

  function register(): void {
    const folder = join(shop, "lib");
    mkdirSync(folder);
    gitIn(folder, ["init", "-q", "--template="]);
    writeFileSync(join(folder, "code.txt"), "library");
    save(folder);
    writeFileSync(join(shop, ".gitmodules"), '[submodule "lib"]\n\tpath = lib\n\turl = ./lib\n');
    commit("submodule");
  }

  const copy = () => git("worktree", "add", "-q", "--detach", place(), "HEAD");

  describe.each(["empty", "no commit", "commit", "staged"] as const)("that is %s", (state) => {
    beforeEach(() => {
      copy();
      writeFileSync(join(place(), "cart.txt"), "new");
    });

    it("is not accepted, and nothing is lost or applied", async () => {
      const folder = nest("vendor/my lib", state);
      await expect(settle("accept")).rejects.toThrow(/own Git repositor.+: vendor\/my lib\./u);
      expect(existsSync(join(folder, ".git"))).toBe(true);
      expect(existsSync(join(folder, "code.txt"))).toBe(state !== "empty");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
      expect(existsSync(join(shop, "vendor"))).toBe(false);
      expect(readdirSync(runs())).toEqual(["copy"]);
    });

    it("is put aside with its worktree, and the patch still holds the rest", async () => {
      const folder = nest("vendor/my lib", state);
      const message = await settle("reject");
      expect(message).toContain("vendor/my lib");
      expect(message).toContain(`The worktree stays in ${place()}`);
      expect(existsSync(join(folder, ".git"))).toBe(true);
      git("apply", patchIn(message) ?? "");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("new");
    });
  });

  it("is handed back by the judge at once, with the reason", async () => {
    copy();
    nest("lib", "commit");
    fakeCodex('console.log("VERDICT: accept");');
    expect(await perform({ judges: true, place: place() })).toMatchObject({ failure: "setup", place: place(), report: expect.stringMatching(/own Git repositor.+: lib\./u) });
    expect(readdirSync(runs())).toEqual(["copy"]);
  });

  it("names no patch when the repository is all there is", async () => {
    copy();
    nest("lib", "no commit");
    const message = await settle("reject");
    expect(message).not.toContain("git apply");
    expect(message).toContain(`The worktree stays in ${place()}`);
    expect(readdirSync(runs())).toEqual(["copy"]);
  });

  it("is found in the subfolder of the task", async () => {
    const cwd = join(shop, "app[1]");
    mkdirSync(cwd);
    writeFileSync(join(cwd, "menu.txt"), "menu");
    commit("app");
    copy();
    nest("app[1]/lib", "no commit");
    await expect(settle("accept", cwd)).rejects.toThrow("app[1]/lib");
    expect(await settle("reject", cwd)).toContain(`The worktree stays in ${place()}`);
  });

  it("can be accepted once its own .git is gone", async () => {
    copy();
    const folder = nest("lib", "commit");
    await expect(settle("accept")).rejects.toThrow("lib");
    removeNow(join(folder, ".git"));
    expect(await settle("accept")).toContain("not committed");
    expect(readFileSync(join(shop, "lib", "code.txt"), "utf8")).toBe("own work");
  });

  it.each(["accept", "reject"] as const)("does not count when it is a registered submodule that did not change, with verdict %s", async (verdict) => {
    register();
    copy();
    writeFileSync(join(place(), "cart.txt"), "new");
    const message = await settle(verdict);
    expect(message).not.toContain("own Git repositor");
    expect(message).toContain(verdict === "accept" ? "not committed" : "put aside");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe(verdict === "accept" ? "new" : "old");
    expect(readFileSync(join(shop, "lib", "code.txt"), "utf8")).toBe("library");
  });

  it("counts when a registered submodule has another commit", async () => {
    register();
    copy();
    const folder = nest("lib", "commit");
    await expect(settle("accept")).rejects.toThrow(/own Git repositor.+: lib\./u);
    expect(readFileSync(join(folder, "code.txt"), "utf8")).toBe("own work");
  });

  describe("in a folder that Git ignores", () => {
    beforeEach(() => {
      writeFileSync(join(shop, ".gitignore"), "dist/\nnode_modules/\n.venv/\n");
      commit("ignore");
      copy();
      writeFileSync(join(place(), "cart.txt"), "new");
    });

    it.each(["accept", "reject"] as const)("keeps the worktree after %s when it has commits, and says where", async (verdict) => {
      const folder = nest("dist/deep/my prototype", "commit");
      const message = await settle(verdict);
      expect(message).toContain("dist/deep/my prototype");
      expect(message).toContain(`The worktree stays in ${place()}`);
      expect(readFileSync(join(folder, "code.txt"), "utf8")).toBe("own work");
      expect(existsSync(join(folder, ".git", "HEAD"))).toBe(true);
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe(verdict === "accept" ? "new" : "old");
    });

    it("counts commits that only another branch has", async () => {
      const folder = nest("dist/prototype", "commit");
      gitIn(folder, ["checkout", "-q", "--orphan", "next"]);
      expect(await settle("accept")).toContain("dist/prototype");
      expect(existsSync(folder)).toBe(true);
    });

    it.each([
      ["has no commits", "dist/prototype", "no commit"],
      ["is a dependency of Node", "node_modules/lib", "commit"],
      ["is a dependency of Python", ".venv/src/lib", "commit"],
    ] as const)("goes with the worktree when it %s", async (_name, path, state) => {
      nest(path, state);
      expect(await settle("accept")).toMatch(/not committed\.$/u);
      expect(existsSync(place())).toBe(false);
    });

    it("is not looked for behind a link", async () => {
      const outside = join(home, "outside");
      mkdirSync(join(place(), "dist"));
      mkdirSync(outside);
      gitIn(outside, ["init", "-q", "--template="]);
      writeFileSync(join(outside, "code.txt"), "own work");
      save(outside);
      symlinkSync(outside, join(place(), "dist", "linked"), LINK_TYPE);
      expect(await settle("accept")).toMatch(/not committed\.$/u);
      expect(existsSync(join(outside, "code.txt"))).toBe(true);
    });

    it("stays also when the agent changed nothing else", async () => {
      fakeCodex(`
        import { mkdirSync, writeFileSync } from "node:fs";
        import { execFileSync } from "node:child_process";
        mkdirSync("dist/prototype", { recursive: true });
        process.chdir("dist/prototype");
        writeFileSync("code.txt", "own work");
        const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "ignore" });
        git("init", "--template=");
        git("add", "-A");
        git("commit", "-m", "own");
        console.log("done");
      `);
      const result = await perform({ check: "node --version" });
      expect(result).toMatchObject({ failure: null, report: expect.stringMatching(/No files were changed\..+dist\/prototype/u) });
      expect(existsSync(join(result.place, "dist", "prototype", "code.txt"))).toBe(true);
    });
  });
});

import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectNames } from "./projects.ts";
import { GIT_SETUP_MS, gitIn, makeHome, removeHome } from "./test-home.ts";

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("ProjectNames", () => {
  let home: string;
  let template: string;

  beforeAll(() => {
    template = makeHome("projects-template");
    gitIn(template, ["init", "-q", "--template="]);
  }, GIT_SETUP_MS);

  afterAll(() => removeHome(template));

  beforeEach(() => {
    home = makeHome("projects");
    cpSync(template, join(home, "shop"), { recursive: true });
    mkdirSync(join(home, "shop", "src"));
  });

  afterEach(() => removeHome(home));

  async function namesOf(...folders: readonly string[]): Promise<readonly (string | undefined)[]> {
    const found = vi.fn<() => void>();
    const projects = new ProjectNames(found);
    const items = folders.map((cwd) => ({ cwd }));
    expect(projects.label(items)).toEqual(items);
    await vi.waitFor(() => expect(found).toHaveBeenCalledTimes(1), 20_000);
    return projects.label(items).map(({ project }) => project);
  }

  it("names a worktree, a subfolder and the repository itself after the repository", async () => {
    const shop = join(home, "shop");
    gitIn(shop, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"]);
    gitIn(shop, ["worktree", "add", "-q", join(home, "worktree")]);
    expect(await namesOf(join(home, "worktree"), join(shop, "src"), shop)).toEqual(["shop", "shop", "shop"]);
  });

  it("names a worktree of a bare repository without its ending", async () => {
    const shop = join(home, "shop");
    gitIn(shop, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"]);
    gitIn(home, ["clone", "-q", "--bare", shop, join(home, "menu.git")]);
    gitIn(home, [`--git-dir=${join(home, "menu.git")}`, "worktree", "add", "-q", join(home, "worktree")]);
    expect(await namesOf(join(home, "worktree"))).toEqual(["menu"]);
  });

  it("asks Git once for each folder and leaves one outside a repository without a name", async () => {
    const asked: string[] = [];
    const found = vi.fn<() => void>();
    const projects = new ProjectNames(found, (_file, args) => {
      asked.push(args[1] ?? "");
      return args[1] === "/src/shop" ? Promise.resolve(".git\n") : Promise.reject(new Error("not a git repository"));
    });
    const items = [{ cwd: "/src/shop" }, { cwd: "/src/shop" }, { cwd: "/plain" }, { cwd: "" }];
    projects.label(items);
    await vi.waitFor(() => expect(found).toHaveBeenCalledTimes(1));
    expect(projects.label(items)).toEqual([{ cwd: "/src/shop", project: "shop" }, { cwd: "/src/shop", project: "shop" }, { cwd: "/plain" }, { cwd: "" }]);
    expect(asked).toEqual(["/src/shop", "/plain"]);
  });

  it("names a folder after Git failed once, but asks again only after five minutes", async () => {
    let now = 1_000_000;
    let isBroken = true;
    const asked: string[] = [];
    const found = vi.fn<() => void>();
    const runner = (_file: string, args: readonly string[]) => {
      asked.push(args[1] ?? "");
      return isBroken ? Promise.reject(new Error("timed out")) : Promise.resolve(".git\n");
    };
    const projects = new ProjectNames(found, runner, () => now);
    const items = [{ cwd: "/src/shop" }];
    projects.label(items);
    await settled();
    isBroken = false;
    now += 5 * 60_000 - 1;
    expect(projects.label(items)).toEqual(items);
    await settled();
    expect(asked).toEqual(["/src/shop"]);
    now += 1;
    projects.label(items);
    await settled();
    expect(asked).toEqual(["/src/shop", "/src/shop"]);
    expect(found).toHaveBeenCalledTimes(1);
    expect(projects.label(items)).toEqual([{ cwd: "/src/shop", project: "shop" }]);
  });

  it("reads a long history with four Git processes at most and reports all names at once", async () => {
    let running = 0;
    let most = 0;
    const found = vi.fn<() => void>();
    const projects = new ProjectNames(found, async () => {
      running += 1;
      most = Math.max(most, running);
      await settled();
      running -= 1;
      return ".git\n";
    });
    const items = Array.from({ length: 10 }, (_, index) => ({ cwd: `/src/shop${index}` }));
    projects.label(items);
    await vi.waitFor(() => expect(found).toHaveBeenCalled());
    expect(projects.label(items).map(({ project }) => project)).toEqual(items.map((_, index) => `shop${index}`));
    await settled();
    expect(found).toHaveBeenCalledTimes(1);
    expect(most).toBe(4);
  });

  it.each([
    ["/src/shop/.git", "shop"],
    ["/src/.config.git", ".config"],
    ["/src/shop/.git/modules/.config", ".config"],
  ])("names the repository with the Git folder %s %s", async (shared, name) => {
    const found = vi.fn<() => void>();
    const projects = new ProjectNames(found, () => Promise.resolve(`${shared}\n`));
    projects.label([{ cwd: "/work" }]);
    await settled();
    expect(projects.label([{ cwd: "/work" }])).toEqual([{ cwd: "/work", project: name }]);
  });
});

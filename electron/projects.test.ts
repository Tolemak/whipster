import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectNames } from "./projects.ts";
import { GIT_SETUP_MS, gitIn, makeHome, removeHome } from "./test-home.ts";

describe("ProjectNames", () => {
  let home: string;

  beforeEach(() => {
    home = makeHome("projects");
    mkdirSync(join(home, "shop", "src"), { recursive: true });
    gitIn(join(home, "shop"), ["init", "-q"]);
  }, GIT_SETUP_MS);

  afterEach(() => removeHome(home));

  async function namesOf(...folders: readonly string[]): Promise<readonly (string | undefined)[]> {
    const found = vi.fn<() => void>();
    const projects = new ProjectNames(found);
    const items = folders.map((cwd) => ({ cwd }));
    expect(projects.label(items)).toEqual(items);
    await vi.waitFor(() => expect(found).toHaveBeenCalledTimes(folders.length), 20_000);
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
});

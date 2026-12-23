import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeHome, removeHome } from "./test-home.ts";
import { belongsToFolder, repoOfWorktree } from "./worktree.ts";

describe("repoOfWorktree", () => {
  let home: string;
  let entry: string;

  beforeEach(() => {
    home = makeHome("worktree");
    entry = join(home, "shop", ".git", "worktrees", "fix");
    mkdirSync(entry, { recursive: true });
    mkdirSync(join(home, "tree"));
    mkdirSync(join(home, "forged"));
    writeFileSync(join(home, "tree", ".git"), `gitdir: ${entry}\n`);
    writeFileSync(join(entry, "gitdir"), `${join(home, "tree", ".git")}\n`);
  });

  afterEach(() => removeHome(home));

  it("names the repository of a worktree that the repository knows", () => {
    expect(repoOfWorktree(join(home, "tree"))).toBe(join(home, "shop").replaceAll("\\", "/"));
  });

  it("refuses a folder that only claims to be a worktree", () => {
    writeFileSync(join(home, "forged", ".git"), `gitdir: ${entry}\n`);
    expect(repoOfWorktree(join(home, "forged"))).toBeNull();
    writeFileSync(join(home, "forged", ".git"), `gitdir: ${join(home, "shop", ".git", "worktrees", "none")}\n`);
    expect(repoOfWorktree(join(home, "forged"))).toBeNull();
    expect(repoOfWorktree(join(home, "shop"))).toBeNull();
    expect(repoOfWorktree(join(home, "missing"))).toBeNull();
  });

  it("names the repository for a session deep inside a known worktree", () => {
    const deep = join(home, "tree", "src", "cart");
    mkdirSync(deep, { recursive: true });
    expect(repoOfWorktree(join(home, "tree", "src"))).toBe(join(home, "shop").replaceAll("\\", "/"));
    expect(repoOfWorktree(deep)).toBe(join(home, "shop").replaceAll("\\", "/"));
  });

  it("refuses a subfolder of a forged worktree, of a normal repository and one that is missing", () => {
    writeFileSync(join(home, "forged", ".git"), `gitdir: ${entry}\n`);
    mkdirSync(join(home, "forged", "src"));
    mkdirSync(join(home, "shop", "src"));
    expect(repoOfWorktree(join(home, "forged", "src"))).toBeNull();
    expect(repoOfWorktree(join(home, "shop", "src"))).toBeNull();
    expect(repoOfWorktree(join(home, "tree", "missing"))).toBeNull();
  });

  it("stops at a normal repository nested in a known worktree", () => {
    const nested = join(home, "tree", "vendor", "lib");
    mkdirSync(join(nested, ".git"), { recursive: true });
    mkdirSync(join(nested, "src"));
    expect(repoOfWorktree(join(nested, "src"))).toBeNull();
  });

  it("refuses a link in a known worktree that leads out of it", () => {
    mkdirSync(join(home, "private"));
    symlinkSync(join(home, "private"), join(home, "tree", "link"), "junction");
    expect(repoOfWorktree(join(home, "tree", "link"))).toBeNull();
  });

  it("lets a session in a worktree subfolder work in the folder that holds the repository only", () => {
    const projects = join(home, "projects");
    const known = join(projects, "app", ".git", "worktrees", "fix");
    const src = join(home, "outside", "src");
    mkdirSync(known, { recursive: true });
    mkdirSync(src, { recursive: true });
    mkdirSync(join(home, "unrelated"));
    writeFileSync(join(home, "outside", ".git"), `gitdir: ${known}\n`);
    writeFileSync(join(known, "gitdir"), `${join(home, "outside", ".git")}\n`);
    expect(belongsToFolder(src, projects)).toBe(true);
    expect(belongsToFolder(src, join(home, "unrelated"))).toBe(false);
  });
});

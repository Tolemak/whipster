import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { repoOfWorktree } from "./worktree.ts";

describe("repoOfWorktree", () => {
  let home: string;
  let entry: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "whipster-worktree-"));
    entry = join(home, "shop", ".git", "worktrees", "fix");
    mkdirSync(entry, { recursive: true });
    mkdirSync(join(home, "tree"));
    mkdirSync(join(home, "forged"));
    writeFileSync(join(home, "tree", ".git"), `gitdir: ${entry}\n`);
    writeFileSync(join(entry, "gitdir"), `${join(home, "tree", ".git")}\n`);
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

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
});

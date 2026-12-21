import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { isInside, mainRepoOf } from "../src/core/policy.ts";

export function belongsToFolder(cwd: string, folder: string): boolean {
  if (isInside(cwd, folder)) {
    return true;
  }
  const repo = repoOfWorktree(cwd);
  if (repo === null || !isInside(repo, folder)) {
    return false;
  }
  try {
    return isInside(realpathSync(repo), realpathSync(folder));
  } catch {
    return false;
  }
}

export function repoOfWorktree(folder: string): string | null {
  try {
    const link = join(folder, ".git");
    const file = readFileSync(link, "utf8");
    const repo = mainRepoOf(file);
    const entry = /^gitdir:\s*(.+?)\s*$/mu.exec(file)?.[1];
    if (repo === null || entry === undefined) {
      return null;
    }
    const known = realpathSync(readFileSync(join(entry, "gitdir"), "utf8").trim());
    const own = realpathSync(link);
    return isInside(known, own) && isInside(own, known) ? repo : null;
  } catch {
    return null;
  }
}

import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { canonical, isInside, mainRepoOf } from "../src/core/policy.ts";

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

function checkoutOf(folder: string): { readonly root: string; readonly repo: string } | null {
  const found = statSync(join(folder, ".git"), { throwIfNoEntry: false });
  if (found === undefined) {
    return dirname(folder) === folder ? null : checkoutOf(dirname(folder));
  }
  const repo = found.isDirectory() ? folder : repoOfWorktree(folder);
  return repo === null ? null : { root: folder, repo: canonical(realpathSync.native(repo)) };
}

export function copyOf(folder: string, reported: string, place = ""): string {
  try {
    const own = realpathSync.native(folder);
    const real = realpathSync.native(reported);
    if (place !== "" && !isInside(real, realpathSync.native(place))) {
      return "";
    }
    const task = checkoutOf(own);
    const caller = checkoutOf(real);
    if (task === null || caller === null || task.repo !== caller.repo || canonical(task.root) === canonical(caller.root)) {
      return "";
    }
    const copy = join(caller.root, relative(task.root, own));
    return isInside(real, copy) ? copy : "";
  } catch {
    return "";
  }
}

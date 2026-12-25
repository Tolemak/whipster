import { basename, dirname, resolve } from "node:path";
import { run, type Run } from "./windows.ts";

const MAX_RUNNING = 4;
const RETRY_MS = 5 * 60_000;

export class ProjectNames {
  private readonly names = new Map<string, string>();
  private readonly nextTry = new Map<string, number>();
  private readonly queue: string[] = [];
  private running = 0;
  private hasNews = false;
  private readonly onFound: () => void;
  private readonly runner: Run;
  private readonly now: () => number;

  constructor(onFound: () => void, runner: Run = run, now: () => number = Date.now) {
    this.onFound = onFound;
    this.runner = runner;
    this.now = now;
  }

  label<T extends { readonly cwd: string }>(items: readonly T[]): readonly (T & { readonly project?: string })[] {
    return items.map((item) => {
      const project = this.nameOf(item.cwd);
      return project === "" ? item : { ...item, project };
    });
  }

  private nameOf(folder: string): string {
    const known = this.names.get(folder);
    if (known === undefined && folder !== "" && this.now() >= (this.nextTry.get(folder) ?? 0)) {
      this.nextTry.set(folder, Infinity);
      this.queue.push(folder);
      this.startNext();
    }
    return known ?? "";
  }

  private startNext(): void {
    const folder = this.running < MAX_RUNNING ? this.queue.shift() : undefined;
    if (folder !== undefined) {
      this.running += 1;
      void this.find(folder);
    }
  }

  private async find(folder: string): Promise<void> {
    const found = await this.runner("git", ["-C", folder, "rev-parse", "--git-common-dir"]).catch(() => "");
    const shared = found.trim();
    if (shared === "") {
      this.nextTry.set(folder, this.now() + RETRY_MS);
    } else {
      this.names.set(folder, repositoryName(resolve(folder, shared)));
      this.hasNews = true;
    }
    this.running -= 1;
    this.startNext();
    if (this.running === 0 && this.hasNews) {
      this.hasNews = false;
      this.onFound();
    }
  }
}

function repositoryName(shared: string): string {
  const name = basename(shared);
  return name === ".git" ? basename(dirname(shared)) : name.replace(/\.git$/u, "");
}

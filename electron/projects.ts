import { basename, dirname, resolve } from "node:path";
import { run, type Run } from "./windows.ts";

export class ProjectNames {
  private readonly names = new Map<string, string>();
  private readonly onFound: () => void;
  private readonly runner: Run;

  constructor(onFound: () => void, runner: Run = run) {
    this.onFound = onFound;
    this.runner = runner;
  }

  label<T extends { readonly cwd: string }>(items: readonly T[]): readonly (T & { readonly project?: string })[] {
    return items.map((item) => {
      const project = this.nameOf(item.cwd);
      return project === "" ? item : { ...item, project };
    });
  }

  private nameOf(folder: string): string {
    const known = this.names.get(folder);
    if (known === undefined && folder !== "") {
      this.names.set(folder, "");
      void this.find(folder);
    }
    return known ?? "";
  }

  private async find(folder: string): Promise<void> {
    const found = await this.runner("git", ["-C", folder, "rev-parse", "--git-common-dir"]).catch(() => "");
    const shared = found.trim();
    if (shared !== "") {
      this.names.set(folder, repositoryName(resolve(folder, shared)));
      this.onFound();
    }
  }
}

function repositoryName(shared: string): string {
  const name = basename(shared);
  return name.startsWith(".") ? basename(dirname(shared)) : name.replace(/\.git$/u, "");
}

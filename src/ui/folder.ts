const UNTELLING = /^(?:worktrees?|repo|whipster-[0-9a-f]{8}|[a-z]:)$/iu;

export function projectName({ cwd, project = "" }: { readonly cwd: string; readonly project?: string }): string {
  if (project !== "") {
    return project;
  }
  const parts = cwd.split(/[\\/]/u).filter(Boolean);
  return parts.findLast((part) => !UNTELLING.test(part)) ?? parts.at(-1) ?? "";
}

import type { RouterTask } from "./ledger.ts";

export type LiveRun = RouterTask & { readonly startedAt: number };

export function liveAgents<T extends { readonly id: string }>(sessions: readonly T[], tasks: readonly RouterTask[]) {
  const groups = sessions.toSorted((a, b) => a.id.localeCompare(b.id)).map((session) => ({ session, runs: new Array<LiveRun>(), called: 0 }));
  const byId = new Map(groups.map((group) => [group.session.id, group]));
  const orphans: LiveRun[] = [];
  let called = 0;
  for (const task of tasks) {
    const startedAt = task.judge?.startedAt ?? task.startedAt;
    if (!task.background || task.state !== "working" || startedAt === null || task.endedAt !== null || byId.has(task.to)) {
      continue;
    }
    const group = byId.get(task.from);
    const runs = group?.runs ?? orphans;
    runs.push({ ...task, startedAt });
    if (group !== undefined) {
      group.called = runs.length;
    }
    called += 1;
  }
  return {
    called,
    all: sessions.length + called,
    groups,
    orphans,
  };
}

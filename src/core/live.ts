import { isOpen, type RouterTask } from "./ledger.ts";
import type { Session } from "./types.ts";

export type LiveRun = RouterTask & { readonly startedAt: number };

type Listed = Pick<Session, "id"> & Partial<Pick<Session, "state" | "lastSeen" | "inactive">>;

export interface Family {
  readonly root: RouterTask;
  readonly live: readonly RouterTask[];
  readonly ended: readonly RouterTask[];
  readonly isLive: boolean;
}

const isAtWork = ({ state }: Listed): boolean => state === "working" || state === "waiting";

export const isWaiting = (task: RouterTask): boolean => task.decision === "wait" && !isOpen(task);

function newestFirst(a: Listed, b: Listed): number {
  return Number(isAtWork(b)) - Number(isAtWork(a)) || (b.lastSeen ?? 0) - (a.lastSeen ?? 0) || a.id.localeCompare(b.id);
}

export function liveAgents<T extends Listed>(sessions: readonly T[], tasks: readonly RouterTask[]) {
  const groups = sessions.toSorted(newestFirst).map((session) => ({ session, runs: new Array<LiveRun>(), called: 0 }));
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
  const active = groups.filter(({ session, runs }) => session.inactive !== true || runs.length > 0);
  return {
    called,
    all: active.length + called,
    groups: active,
    inactive: groups.filter(({ session, runs }) => session.inactive === true && runs.length === 0),
    orphans,
  };
}

function activityOf({ sentAt, startedAt, endedAt, judge }: RouterTask): number {
  return Math.max(sentAt, startedAt ?? 0, endedAt ?? 0, judge?.startedAt ?? 0);
}

export function arrangeTasks(tasks: readonly RouterTask[], sessions: readonly Listed[]): readonly Family[] {
  const away = new Set(sessions.filter(({ inactive }) => inactive === true).map(({ id }) => id));
  const ids = new Set(tasks.map(({ id }) => id));
  const isPart = (task: RouterTask) => task.parentId !== null && ids.has(task.rootId);
  const isLive = (task: RouterTask) => isWaiting(task) || (isOpen(task) && (task.background || !away.has(task.to)));
  return tasks
    .toReversed()
    .filter((task) => !isPart(task))
    .map((root) => {
      const parts = tasks.filter((task) => isPart(task) && task.rootId === root.id);
      const all = [root, ...parts];
      return {
        root,
        live: parts.filter(isLive),
        ended: parts.filter((part) => !isLive(part)),
        isLive: all.some(isLive),
        isBusy: all.some((task) => isLive(task) && task.state !== "queued"),
        at: Math.max(...all.map(activityOf)),
      };
    })
    .toSorted((a, b) => Number(b.isBusy) - Number(a.isBusy) || b.at - a.at);
}

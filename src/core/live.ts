import { isForUser, type Routing } from "./flow.ts";
import { isOpen, type RouterTask } from "./ledger.ts";
import type { Session } from "./types.ts";

export const QUIET_AFTER_MINUTES = 10;
export const REMIND_AFTER_MINUTES = 15;

type Listed = Pick<Session, "id"> & Partial<Pick<Session, "state" | "lastSeen" | "inactive">>;

type Stage = "waiting" | "working" | "queued" | "ended";

export interface Family {
  readonly root: RouterTask;
  readonly live: readonly RouterTask[];
  readonly ended: readonly RouterTask[];
}

interface Staged extends Family {
  readonly stage: Stage;
  readonly at: number;
}

const isAtWork = ({ state }: Listed): boolean => state === "working" || state === "waiting";

export const isWaiting = (task: RouterTask): boolean => task.decision === "wait" && !isOpen(task);

export const waitsForUser = (task: RouterTask, routing: Routing): boolean => isWaiting(task) && isForUser(routing, task);

export const startOf = ({ judge, startedAt }: RouterTask): number | null => judge?.startedAt ?? startedAt;

function newestFirst(a: Listed, b: Listed): number {
  return Number(isAtWork(b)) - Number(isAtWork(a)) || (b.lastSeen ?? 0) - (a.lastSeen ?? 0) || a.id.localeCompare(b.id);
}

export function liveAgents<T extends Listed>(sessions: readonly T[], tasks: readonly RouterTask[]) {
  const ids = new Set(sessions.map(({ id }) => id));
  const runs = tasks.filter((task) => task.background && task.state === "working" && startOf(task) !== null && task.endedAt === null && !ids.has(task.to));
  const groups = sessions
    .toSorted(newestFirst)
    .map((session) => ({ session, called: runs.filter(({ from }) => from === session.id).length }));
  const active = groups.filter(({ session, called }) => session.inactive !== true || called > 0);
  return {
    called: runs.length,
    all: active.length + runs.length,
    groups: active,
    inactive: groups.filter(({ session, called }) => session.inactive === true && called === 0),
  };
}

function activityOf(task: RouterTask): number {
  return Math.max(task.sentAt, task.startedAt ?? 0, task.endedAt ?? 0, startOf(task) ?? 0);
}

function stageOf(root: RouterTask, active: readonly RouterTask[]): Stage {
  if (active.length === 0) {
    return isWaiting(root) ? "waiting" : "ended";
  }
  return active.some(({ state }) => state === "working") ? "working" : "queued";
}

function rootOf({ id, parentId, rootId }: RouterTask, byId: ReadonlyMap<string, RouterTask>): string {
  if (parentId === null) {
    return id;
  }
  const known = rootId === id ? byId.get(parentId)?.rootId : rootId;
  const root = byId.get(known ?? "");
  return root?.parentId === null ? root.id : id;
}

export function arrangeTasks(tasks: readonly RouterTask[], sessions: readonly Listed[]): Readonly<Record<Stage, readonly Family[]>> {
  const away = new Set(sessions.filter(({ inactive }) => inactive === true).map(({ id }) => id));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const isPart = (task: RouterTask) => rootOf(task, byId) !== task.id;
  const isActive = (task: RouterTask) => isOpen(task) && (task.background || !away.has(task.to));
  const families = tasks
    .toReversed()
    .filter((task) => !isPart(task))
    .map((root): Staged => {
      const parts = tasks.filter((task) => isPart(task) && rootOf(task, byId) === root.id && !isWaiting(task));
      const all = [root, ...parts];
      return {
        root,
        live: parts.filter(isActive),
        ended: parts.filter((part) => !isActive(part)),
        stage: stageOf(root, all.filter(isActive)),
        at: Math.max(...all.map(activityOf)),
      };
    });
  const whole = new Set(families.filter(({ stage }) => stage === "waiting").map(({ root }) => root.id));
  const alone = tasks
    .filter((task) => isWaiting(task) && !whole.has(task.id))
    .map((root): Staged => ({ root, live: [], ended: [], stage: "waiting", at: activityOf(root) }));
  const sorted = [...families, ...alone].toSorted((a, b) => b.at - a.at);
  const at = (stage: Stage) => sorted.filter((family) => family.stage === stage);
  return { waiting: at("waiting"), working: at("working"), queued: at("queued"), ended: at("ended") };
}

export function arrangeDesk<T extends Listed>(sessions: readonly T[], tasks: readonly RouterTask[], routing: Routing) {
  const { called: running, all, groups, inactive } = liveAgents(sessions, tasks);
  const { waiting, working, queued, ended } = arrangeTasks(tasks, sessions);
  const ids = new Set(sessions.map(({ id }) => id));
  const rows = [...groups, ...inactive].map(({ session, called }) => ({
    session,
    called,
    families: working.filter(({ root }) => root.from === session.id),
  }));
  const isBusy = ({ session, families }: (typeof rows)[number]) => families.length > 0 || (session.inactive !== true && isAtWork(session));
  const resting = rows.filter((row) => !isBusy(row));
  return {
    called: running,
    all,
    waiting: waiting.filter(({ root }) => isForUser(routing, root)),
    undecided: waiting.filter(({ root }) => !isForUser(routing, root)),
    working: rows.filter(isBusy),
    strays: working.filter(({ root }) => !ids.has(root.from)),
    queued,
    finished: resting.filter(({ session }) => session.inactive !== true),
    inactive: resting.filter(({ session }) => session.inactive === true),
    ended,
  };
}

import { isOpen, type RouterTask } from "../src/core/ledger.ts";
import { isWaiting, REMIND_AFTER_MINUTES, waitsForUser } from "../src/core/live.ts";
import type { AppState, Session } from "../src/core/types.ts";
import { MESSAGES, type Lang } from "../src/i18n.ts";

const REMIND_AFTER_MS = REMIND_AFTER_MINUTES * 60_000;

type Kind = "approval" | "waiting" | "limit" | "limit-back" | "error" | "silence" | "change" | "report" | "reminder";

/** What leaves Whipster: the project and what waits, never the text of a task, a command, a path or notes. */
export interface Message {
  readonly title: string;
  readonly text: string;
  readonly kind: Kind;
}

/** The title and body of the system notification may name the task or the tool. */
export interface Notice {
  readonly title: string;
  readonly body: string;
  readonly kind: Kind;
  readonly message: Message;
}

interface Subject {
  readonly name: string;
  readonly project: string;
}

interface Wait {
  readonly due: number;
  readonly isDone: boolean;
}

function noticeOf(kind: Kind, { name, project }: Subject, body: string, what = body): Notice {
  return { title: `Whipster · ${name}`, body, kind, message: { title: "Whipster", text: `${project}: ${what}`, kind } };
}

function subjectOf({ project, source }: Session): Subject {
  const name = project ?? source;
  return { name, project: name };
}

/** The session that sent the task, for a part the one that sent the whole task. */
function senderOf({ from, rootId }: RouterTask, senders: ReadonlyMap<string, string>): string {
  return from.startsWith("background:") ? (senders.get(rootId) ?? from) : from;
}

export function limitNotices(sessions: readonly Session[], lang: Lang): Notice[] {
  return sessions.map((session) => noticeOf("limit-back", subjectOf(session), MESSAGES[lang].alerts.limitBack));
}

export function notices(clock: () => number = Date.now) {
  let seen: Set<string> | undefined;
  let listed = new Set<string>();
  let waits = new Map<string, Wait>();
  return ({ sessions, tasks, approvals, routing }: AppState, lang: Lang): Notice[] => {
    const text = MESSAGES[lang];
    const now = clock();
    const fresh: Notice[] = [];
    const active = new Set<string>();
    const waiting = new Map<string, Wait>();
    const add = (key: string, notice: Notice) => {
      if (seen !== undefined && !seen.has(key) && !active.has(key)) {
        fresh.push(notice);
      }
      active.add(key);
    };
    /** For a change: a session has its own `overdue`, which leaves out the sleep of the computer. */
    const remind = (key: string, start: number, subject: Subject, what: string) => {
      const known = waits.get(key);
      const due = known?.due ?? start + REMIND_AFTER_MS;
      const isDone = now >= due;
      if (known?.isDone === false && isDone) {
        fresh.push(noticeOf("reminder", subject, `${text.alerts.reminder}: ${what}`));
      }
      waiting.set(key, { due, isDone: isDone || known?.isDone === true });
    };
    const asked = new Set(approvals.map(({ sessionId }) => sessionId));
    const projects = new Map(sessions.map(({ id, project }) => [id, project]));
    for (const { id, sessionId, source, toolName } of approvals) {
      add(`approval:${id}`, noticeOf("approval", { name: source, project: projects.get(sessionId) ?? source }, toolName, text.alerts.approval));
    }
    const idle = new Set<string>();
    for (const session of sessions) {
      const subject = subjectOf(session);
      const isLimited = session.limit?.isBack === false;
      if (session.state === "idle") {
        idle.add(session.id);
      }
      if (session.state === "working" && session.quietMinutes > 0 && !isLimited) {
        add(`silent:${session.id}`, noticeOf("silence", subject, text.alerts.silent));
      }
      if (session.state === "waiting") {
        const reason = session.failure ?? "waiting";
        const key = `${reason}:${session.id}`;
        if ((reason === "waiting" && asked.has(session.id)) || session.limit?.isRestored === true) {
          active.add(key);
        } else {
          add(key, noticeOf(reason, subject, text.alerts[reason]));
        }
        if (session.overdue === true && (reason !== "limit" || session.limit?.isBack === true)) {
          const what = reason === "limit" ? text.alerts.limitBack : text.alerts[reason];
          const overdue = `overdue:${session.id}`;
          if (listed.has(session.id)) {
            add(overdue, noticeOf("reminder", subject, text.alerts.overdue, `${text.alerts.reminder}: ${what}`));
          } else {
            active.add(overdue);
          }
        }
      }
    }
    const senders = new Map(tasks.map(({ id, from }) => [id, from]));
    for (const task of tasks) {
      const key = `${task.id}:${task.rounds}`;
      const decision = `decision:${key}`;
      const report = `report:${key}`;
      const subject = { name: task.title ?? task.id, project: task.project ?? task.fromSource };
      const isGone = !projects.has(senderOf(task, senders));
      const isAskedNow = waitsForUser(task, routing) || (isWaiting(task) && isGone);
      const isAsked = seen?.has(decision) === true;
      const left = `left:${key}`;
      const hasLeft = seen?.has(left) === true || (isGone && (isAskedNow || isAsked));
      if (hasLeft) {
        active.add(left);
      }
      if (isAskedNow) {
        add(decision, noticeOf("change", subject, text.decisions.wait));
        remind(decision, seen === undefined ? (task.endedAt ?? 0) : now, subject, text.decisions.wait);
      } else if (isAsked) {
        active.add(decision);
        const wait = waits.get(decision);
        if (wait !== undefined) {
          waiting.set(decision, wait);
        }
      }
      const isTold = isAskedNow || (isAsked && (isWaiting(task) || hasLeft));
      if (!isTold && !isOpen(task) && !task.returned) {
        const isLost = isGone && task.failure !== "closed";
        if (isLost || idle.has(task.from) || seen?.has(report) === true || seen === undefined) {
          add(report, noticeOf("report", subject, text.alerts.report));
        }
      }
    }
    seen = active;
    listed = new Set(sessions.map(({ id }) => id));
    waits = waiting;
    return fresh;
  };
}

import { isOpen } from "../src/core/ledger.ts";
import { waitsForUser } from "../src/core/live.ts";
import type { AppState, Session } from "../src/core/types.ts";
import { MESSAGES, type Lang } from "../src/i18n.ts";

export interface Notice {
  readonly title: string;
  readonly body: string;
}

export function limitNotices(sessions: readonly Session[], lang: Lang): Notice[] {
  return sessions.map(({ project, source }) => ({ title: `Whipster · ${project ?? source}`, body: MESSAGES[lang].alerts.limitBack }));
}

export function notices() {
  let seen: Set<string> | undefined;
  return ({ sessions, tasks, approvals, routing }: AppState, lang: Lang): Notice[] => {
    const text = MESSAGES[lang];
    const fresh: Notice[] = [];
    const active = new Set<string>();
    const add = (key: string, name: string, body: string) => {
      if (seen !== undefined && !seen.has(key) && !active.has(key)) {
        fresh.push({ title: `Whipster · ${name}`, body });
      }
      active.add(key);
    };
    const asked = new Set(approvals.map(({ sessionId }) => sessionId));
    for (const approval of approvals) {
      add(`approval:${approval.id}`, approval.source, approval.toolName);
    }
    const idle = new Set<string>();
    for (const session of sessions) {
      if (session.state === "idle") {
        idle.add(session.id);
      }
      const name = session.project ?? session.source;
      if (session.state === "working" && session.quietMinutes > 0) {
        add(`silent:${session.id}`, name, text.alerts.silent);
      }
      if (session.state === "waiting") {
        const reason = session.failure ?? "waiting";
        const key = `${reason}:${session.id}`;
        if ((reason === "waiting" && asked.has(session.id)) || session.limit?.isRestored === true) {
          active.add(key);
        } else {
          add(key, name, text.alerts[reason]);
        }
        if (session.overdue === true && reason !== "limit") {
          add(`overdue:${session.id}`, name, text.alerts.overdue);
        }
      }
    }
    for (const task of tasks) {
      const key = `${task.id}:${task.rounds}`;
      const name = task.title ?? task.id;
      if (waitsForUser(task, routing)) {
        add(`decision:${key}`, name, text.decisions.wait);
      } else if (!isOpen(task) && !task.returned) {
        const report = `report:${key}`;
        if (idle.has(task.from) || seen?.has(report) === true || seen === undefined) {
          add(report, name, text.alerts.report);
        }
      }
    }
    seen = active;
    return fresh;
  };
}

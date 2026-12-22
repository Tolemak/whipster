import { useEffect, useState } from "react";
import type { liveAgents, LiveRun } from "../core/live.ts";
import { isInside } from "../core/policy.ts";
import type { AppState, Session } from "../core/types.ts";
import { CLIENT_NAMES, SOURCE_NAMES, type Messages } from "../i18n.ts";
import { duration } from "./duration.ts";
import type { Hit } from "./Overseer.tsx";
import "./SessionList.css";

interface Props {
  readonly agents: ReturnType<typeof liveAgents<Session>>;
  readonly state: AppState;
  readonly text: Messages;
  readonly hit: Hit | null;
}

function canWhip(session: Session, { settings }: AppState): boolean {
  const { folders, sources } = settings;
  const inScope = folders.length === 0 || folders.some((folder) => isInside(session.cwd, folder));
  return sources[session.source].whip && inScope;
}

function blowOf(session: Session, hit: Hit | null): string {
  if (hit?.session !== session.id) {
    return "";
  }
  return hit.real ? " hit real" : " hit";
}

function Run({ run, text, caller = false }: { readonly run: LiveRun; readonly text: Messages; readonly caller?: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const project = run.cwd.split(/[\\/]/u).findLast(Boolean) ?? run.cwd;
  const title = run.role.trim() || run.text.trim().slice(0, 80) || run.kind;
  return (
    <div className="run">
      <b>{run.judge ? CLIENT_NAMES[run.judge.client] : SOURCE_NAMES[run.toSource]} · {project}</b>
      <span>{run.judge ? text.presets.review : title} · {duration(Math.max(0, now - run.startedAt))}</span>
      {caller && <small>{text.caller}: {SOURCE_NAMES[run.fromSource]}</small>}
    </div>
  );
}

export function SessionList({ state, agents, text, hit }: Props) {
  const [lost, setLost] = useState<string | null>(null);
  const show = async (id: string) => setLost((await window.whipster.showSession(id)) ? null : id);
  return (
    <ul className="sessions">
      {agents.groups.map(({ session, runs, called }) => {
        const allowed = canWhip(session, state);
        const done = session.tasks.filter((task) => task.status === "done").length;
        return (
          <li
            key={session.id}
            data-platform={session.id}
            data-session={session.id}
            className={`${session.source.split("-")[0]} ${session.state}${blowOf(session, hit)}`}
          >
            <span className="source">{SOURCE_NAMES[session.source]}</span>
            <strong>{session.cwd.split(/[\\/]/u).findLast(Boolean) ?? session.id}</strong>
            <em>{text.states[session.state]}</em>
            <output aria-label={text.called}>{text.called}: {called}</output>
            <progress max={Math.max(1, session.tasks.length)} value={done} aria-label={text.progress} />
            <small>
              {text.progress}: {done}/{session.tasks.length} · {text.whips}: {session.whips}
              {session.quietMinutes > 0 && ` · ${text.quiet}: ${session.quietMinutes}`}
            </small>
            <button
              type="button"
              disabled={!allowed}
              aria-pressed={session.armed}
              title={allowed ? text.whipHint : text.whipOff}
              onClick={() => void window.whipster.whip(session.id)}
            >
              {session.armed ? text.armed : text.whip}
            </button>
            <button type="button" title={text.showHint} onClick={() => void show(session.id)}>
              {lost === session.id ? text.noWindow : text.show}
            </button>
            {runs.map((run) => <Run key={run.id} run={run} text={text} />)}
          </li>
        );
      })}
      {agents.orphans.map((run) => (
        <li key={run.id} className={run.toSource.split("-")[0]}>
          <Run run={run} text={text} caller />
        </li>
      ))}
    </ul>
  );
}

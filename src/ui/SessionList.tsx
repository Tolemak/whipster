import { useState } from "react";
import { isInside } from "../core/policy.ts";
import type { AppState, Session } from "../core/types.ts";
import { SOURCE_NAMES, type Messages } from "../i18n.ts";
import type { Hit } from "./Overseer.tsx";
import "./SessionList.css";

interface Props {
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

export function SessionList({ state, text, hit }: Props) {
  const [lost, setLost] = useState<string | null>(null);
  const show = async (id: string) => setLost((await window.whipster.showSession(id)) ? null : id);
  const sessions = state.sessions.toSorted((a, b) => a.id.localeCompare(b.id));
  return (
    <ul className="sessions">
      {sessions.map((session) => {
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
          </li>
        );
      })}
    </ul>
  );
}

import { useState } from "react";
import type { arrangeDesk } from "../core/live.ts";
import { isInside } from "../core/policy.ts";
import type { AppState, Session } from "../core/types.ts";
import { SOURCE_NAMES, type Lang, type Messages } from "../i18n.ts";
import { projectName } from "./folder.ts";
import type { Hit } from "./Overseer.tsx";
import { PagedList } from "./PagedList.tsx";
import { TaskList } from "./TaskList.tsx";
import "./SessionList.css";

type Row = ReturnType<typeof arrangeDesk<Session>>["working"][number];

interface Shared {
  readonly state: AppState;
  readonly text: Messages;
  readonly lang: Lang;
  readonly hit: Hit | null;
}

interface Props extends Shared {
  readonly rows: readonly Row[];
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

function statusOf({ state, limit }: Session, text: Messages, lang: Lang): string {
  if (limit === undefined) {
    return text.states[state];
  }
  if (limit.isBack) {
    return text.limitBack;
  }
  return limit.until === null ? text.limitUnknown : `${text.limitWait} ${new Date(limit.until).toLocaleString(lang)}`;
}

function Facts({ session, called, text }: { readonly session: Session; readonly called: number; readonly text: Messages }) {
  const { tasks, whips, quietMinutes } = session;
  const done = tasks.filter((task) => task.status === "done").length;
  return (
    <div className="facts">
      {called > 0 && (
        <output aria-label={text.called}>
          {text.called}: {called}
        </output>
      )}
      {tasks.length > 0 && (
        <span>
          <progress max={tasks.length} value={done} aria-label={text.progress} /> {text.progress}: {done}/{tasks.length}
        </span>
      )}
      {whips > 0 && (
        <span>
          {text.whips}: {whips}
        </span>
      )}
      {quietMinutes > 0 && (
        <span>
          {text.quiet}: {quietMinutes}
        </span>
      )}
    </div>
  );
}

function SessionRow({ row: { session, called, families }, state, text, lang, hit }: Shared & { readonly row: Row }) {
  const [isLost, setLost] = useState(false);
  const show = async () => setLost(!(await window.whipster.showSession(session.id)));
  const allowed = canWhip(session, state);
  const name = projectName(session) || session.id;
  const isAway = session.inactive === true && families.length === 0;
  return (
    <li data-session={session.id} className={`${session.source.split("-")[0]} ${isAway ? "inactive" : session.state}${blowOf(session, hit)}`}>
      <div className="who">
        <strong title={[name, session.cwd].filter(Boolean).join("\n")}>{name}</strong>
        <span className="source">{SOURCE_NAMES[session.source]}</span>
        <em>{isAway ? text.inactive : statusOf(session, text, lang)}</em>
      </div>
      <div className="buttons">
        <button
          type="button"
          disabled={!allowed}
          aria-pressed={session.armed}
          title={allowed ? text.whipHint : text.whipOff}
          onClick={() => void window.whipster.whip(session.id)}
        >
          {session.armed ? text.armed : text.whip}
        </button>
        <button type="button" title={text.showHint} onClick={() => void show()}>
          {text.show}
        </button>
      </div>
      <Facts session={session} called={called} text={text} />
      {isLost && (
        <p className="lost" role="status">
          {text.noWindow}
        </p>
      )}
      <TaskList families={families} text={text} lang={lang} />
    </li>
  );
}

export function SessionList({ rows, ...shared }: Props) {
  const items = rows.map((row) => <SessionRow key={row.session.id} row={row} {...shared} />);
  return <PagedList className="sessions" items={items} text={shared.text} />;
}

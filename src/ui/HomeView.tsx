import { useState, type ReactNode } from "react";
import { arrangeDesk, type Family } from "../core/live.ts";
import type { AppState } from "../core/types.ts";
import type { Lang, Messages } from "../i18n.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Backlog } from "./Backlog.tsx";
import { ConfirmButton } from "./ConfirmButton.tsx";
import type { Hit } from "./Overseer.tsx";
import { SessionList } from "./SessionList.tsx";
import { ShiftReport } from "./ShiftReport.tsx";
import { TaskList } from "./TaskList.tsx";
import "./HomeView.css";

interface Props {
  readonly state: AppState;
  readonly text: Messages;
  readonly lang: Lang;
  readonly hit: Hit | null;
}

interface FoldedProps {
  readonly title: string;
  readonly count: number;
  readonly children: ReactNode;
}

function Folded({ title, count, children }: FoldedProps) {
  if (count === 0) {
    return null;
  }
  return (
    <details className="ended">
      <summary>
        {title}: {count}
      </summary>
      {children}
    </details>
  );
}

function Counts({ state, text, called, all }: Pick<Props, "state" | "text"> & { readonly called: number; readonly all: number }) {
  return (
    <header className="agent-counts">
      <h2>{text.atWork}</h2>
      <output aria-label={text.called}>
        {text.called}: {called}
      </output>
      <output aria-label={text.allAgents}>
        {text.allAgents}: {all}
      </output>
      <label className="inline" title={text.turboHint}>
        <input
          type="checkbox"
          role="switch"
          checked={state.settings.turbo}
          onChange={(event) => void window.whipster.saveSettings({ ...state.settings, turbo: event.target.checked })}
        />
        Turbo
      </label>
    </header>
  );
}

function rejectAll(families: readonly Family[]): void {
  void families.reduce(
    (before, { root }) => before.then(() => window.whipster.decideChange(root.id, "reject", "", { round: root.rounds, forUser: false })).catch(() => {}),
    Promise.resolve(),
  );
}

export function HomeView({ state, text, lang, hit }: Props) {
  const { approvals, sessions, tasks, backlog, shift, routing } = state;
  const { called, all, waiting, undecided, working, strays, queued, finished, inactive, ended } = arrangeDesk(sessions, tasks, routing);
  const [asked, setAsked] = useState<readonly Family[]>([]);
  const shared = { state, text, lang, hit };
  return (
    <div className="home">
      <section className="waiting">
        <h2>{text.waiting}</h2>
        {approvals.length + waiting.length === 0 && <p className="quiet">{text.nothingWaits}</p>}
        {approvals.map((approval) => (
          <ApprovalCard key={approval.id} approval={approval} text={text} />
        ))}
        <TaskList families={waiting} text={text} lang={lang} decides />
      </section>
      <section className="at-work">
        <Counts state={state} text={text} called={called} all={all} />
        {working.length + strays.length + queued.length === 0 && <p className="empty">{sessions.length === 0 ? text.noSessions : text.noActive}</p>}
        <SessionList rows={working} {...shared} />
        {strays.length > 0 && (
          <>
            <h3>{text.strays}</h3>
            <TaskList families={strays} text={text} lang={lang} />
          </>
        )}
        {queued.length > 0 && (
          <>
            <h3>
              {text.queued}: {queued.length}
            </h3>
            <TaskList families={queued} text={text} lang={lang} />
          </>
        )}
      </section>
      <div className="folded">
        <Folded title={text.saved} count={backlog.length}>
          <Backlog tasks={backlog} text={text} lang={lang} />
        </Folded>
        <Folded title={text.undecided} count={undecided.length}>
          <div className="reject-all">
            <ConfirmButton
              text={text}
              words={{ button: text.rejectAll, question: text.askRejectAll(asked.length), confirm: text.reject }}
              onAsk={() => setAsked(undecided)}
              onConfirm={() => rejectAll(asked)}
            />
          </div>
          <TaskList families={undecided} text={text} lang={lang} decides />
        </Folded>
        <Folded title={text.finishedSessions} count={finished.length}>
          <SessionList rows={finished} {...shared} />
        </Folded>
        <Folded title={text.inactiveSessions} count={inactive.length}>
          <SessionList rows={inactive} {...shared} />
        </Folded>
        <Folded title={text.endedTasks} count={ended.length}>
          <TaskList families={ended} text={text} lang={lang} />
        </Folded>
      </div>
      <section className="today">
        <h2>{text.today}</h2>
        <ShiftReport shift={shift} text={text} />
      </section>
    </div>
  );
}

import { useState, type ReactNode } from "react";
import { PRESETS, type Flow, type Routing } from "../core/flow.ts";
import { canOverride, isOpen, type CheckFailure, type RouterTask } from "../core/ledger.ts";
import { clientOf } from "../core/limits.ts";
import { arrangeTasks, isWaiting, type Family } from "../core/live.ts";
import { SOURCES, type AppState } from "../core/types.ts";
import { SOURCE_NAMES, type Lang, type Messages } from "../i18n.ts";
import { duration } from "./duration.ts";
import { PagedList } from "./PagedList.tsx";
import { Pools } from "./Pools.tsx";
import { RouterStats } from "./RouterStats.tsx";
import "./RouterView.css";

interface Props {
  readonly state: AppState;
  readonly text: Messages;
}

interface ViewProps extends Props {
  readonly lang: Lang;
  readonly onConnect: () => void;
}

function save(routing: Routing): void {
  void window.whipster.saveRouting(routing);
}

function newFlow(name: string, connected: AppState["connected"]): Flow {
  const available = SOURCES.filter((source) => connected[clientOf(source)]);
  const main = available[0] ?? "claude-desktop";
  const providers = available.filter((source) => clientOf(source) !== clientOf(main));
  return {
    id: crypto.randomUUID(),
    name,
    main,
    pools: [{ id: crypto.randomUUID(), name: "tests", providers, pick: "smart", ask: true, background: true, shared: false, delegate: false, decider: "lead", models: {} }],
  };
}

function detailsOf(task: RouterTask, text: Messages, lang: Lang): string {
  const spent = task.endedAt === null ? [] : [duration(task.endedAt - task.sentAt)];
  const tokens = task.tokens === null ? [] : [`${new Intl.NumberFormat(lang, { notation: "compact" }).format(task.tokens)} ${text.tokens}`];
  const reason = task.stopReason ?? task.failure;
  const failure = reason === null ? [] : [reason === "permission" || reason === "max-turns" || reason === "no-report" ? text.stops[reason] : text.failures[reason]];
  const decision = task.decision === null ? [] : [task.override === undefined ? text.decisions[task.decision] : text.overridden];
  return ["", ...spent, ...tokens, ...failure, ...decision].join(" · ");
}

function blockedBy(task: RouterTask, text: Messages): string {
  if (task.stopReason === "no-report") {
    return text.acceptUnknown;
  }
  if (task.failure === "check-not-run") {
    return text.acceptNotRun;
  }
  return canOverride(task) ? text.acceptFailed : text.acceptBlocked;
}

function Decision({ task, text }: { readonly task: RouterTask; readonly text: Messages }) {
  const { id } = task;
  const isChecked = task.failure === null;
  const mayOverride = canOverride(task);
  const [notes, setNotes] = useState("");
  const isEmpty = notes.trim() === "";
  const hint = mayOverride ? text.notesOrReason : text.notes;
  return (
    <span className="decide">
      {mayOverride ? (
        <button type="button" disabled={isEmpty} onClick={() => void window.whipster.decideChange(id, "accept", notes)}>
          {text.acceptAnyway}
        </button>
      ) : (
        <button type="button" disabled={!isChecked} onClick={() => void window.whipster.decideChange(id, "accept")}>
          {text.accept}
        </button>
      )}
      <button type="button" onClick={() => void window.whipster.decideChange(id, "reject")}>
        {text.reject}
      </button>
      <input aria-label={hint} placeholder={hint} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
      <button type="button" disabled={isEmpty} onClick={() => void window.whipster.decideChange(id, "redo", notes)}>
        {text.sendBack}
      </button>
      {!isChecked && <small>{blockedBy(task, text)}</small>}
    </span>
  );
}

function exitText({ code, signal, timedOut }: CheckFailure, text: Messages): string {
  if (timedOut) {
    return text.checkTimedOut;
  }
  if (signal !== null) {
    return text.checkSignal(signal);
  }
  return code === null ? text.checkNoExit : text.checkCode(code);
}

function FailedCheck({ failure, text }: { readonly failure: CheckFailure; readonly text: Messages }) {
  const where = failure.byCommand === true ? text.checkByCommand : `${text.checkStep}: ${failure.step || text.checkUnknownStep}`;
  return (
    <details className="check-failure">
      <summary>
        {where} · {exitText(failure, text)}
      </summary>
      <pre aria-label={text.checkOutput}>{failure.output || text.checkNoOutput}</pre>
    </details>
  );
}

function Task({ task, text, lang, children }: { readonly task: RouterTask; readonly text: Messages; readonly lang: Lang; readonly children?: ReactNode }) {
  const preset = PRESETS.find((name) => name === task.kind);
  return (
    <li className={task.state}>
      <b>{text.taskStates[task.state]}</b>
      <span>
        {task.parentId !== null && `${text.partFrom} `}
        {SOURCE_NAMES[task.fromSource]} → {SOURCE_NAMES[task.toSource]} ·{" "}
        {preset === undefined ? task.kind : text.presets[preset]}
        {detailsOf(task, text, lang)}
        {task.role !== "" && ` · ${task.role}`}
      </span>
      {isWaiting(task) && <Decision task={task} text={text} />}
      {task.background && isOpen(task) && (
        <button type="button" onClick={() => void window.whipster.cancelTask(task.id)}>
          {text.stop}
        </button>
      )}
      <small>{task.text}</small>
      {task.checkFailure !== undefined && <FailedCheck failure={task.checkFailure} text={text} />}
      {task.result !== "" && (
        <details>
          <summary>{text.report}</summary>
          <pre>{[task.result, task.place, task.earlier].filter(Boolean).join("\n\n")}</pre>
        </details>
      )}
      {children}
    </li>
  );
}

function TaskFamily({ family, text, lang }: { readonly family: Family; readonly text: Messages; readonly lang: Lang }) {
  const { root, live, ended } = family;
  const listOf = (parts: readonly RouterTask[]) => (
    <ul className="parts">
      {parts.map((part) => <Task key={part.id} task={part} text={text} lang={lang} />)}
    </ul>
  );
  return (
    <Task task={root} text={text} lang={lang}>
      {live.length > 0 && listOf(live)}
      {ended.length > 0 && (
        <details>
          <summary>
            {text.endedParts}: {ended.length}
          </summary>
          {listOf(ended)}
        </details>
      )}
    </Task>
  );
}

function Tasks({ state, text, lang }: Props & { readonly lang: Lang }) {
  const families = arrangeTasks(state.tasks, state.sessions);
  const rows = (isLive: boolean) =>
    families
      .filter((family) => family.isLive === isLive)
      .map((family) => <TaskFamily key={family.root.id} family={family} text={text} lang={lang} />);
  const live = rows(true);
  const ended = rows(false);
  return (
    <section className="card tasks">
      <h2>{text.routed}</h2>
      {live.length === 0 && <p>{ended.length === 0 ? text.noTasks : text.noLiveTasks}</p>}
      <PagedList items={live} text={text} />
      {ended.length > 0 && (
        <details className="ended">
          <summary>
            {text.endedTasks}: {ended.length}
          </summary>
          <PagedList items={ended} text={text} />
        </details>
      )}
    </section>
  );
}

export function RouterView({ state, text, lang, onConnect }: ViewProps) {
  const { routing } = state;
  const [picked, setPicked] = useState<string | null>(routing.active);
  const flow = routing.flows.find(({ id }) => id === picked) ?? routing.flows[0];
  const update = (next: Flow) =>
    save({ ...routing, flows: routing.flows.map((item) => (item.id === next.id ? next : item)) });
  const create = () => {
    const next = newFlow(`${text.flow} ${routing.flows.length + 1}`, state.connected);
    setPicked(next.id);
    save({ ...routing, flows: [...routing.flows, next] });
  };
  const isOn = flow !== undefined && routing.active === flow.id;

  return (
    <div className="router">
      <div className="flows" data-platform="flows">
        {routing.flows.map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={id === flow?.id} onClick={() => setPicked(id)}>
            {routing.active === id ? `● ${name}` : name}
          </button>
        ))}
        <button type="button" onClick={create}>
          + {text.newFlow}
        </button>
      </div>
      {flow === undefined ? (
        <p className="empty">{text.noFlows}</p>
      ) : (
        <>
          <div className="toolbar">
            <input
              key={`${flow.id}:${flow.name}`}
              aria-label={text.flowName}
              defaultValue={flow.name}
              maxLength={40}
              onBlur={(event) => update({ ...flow, name: event.target.value })}
            />
            <button type="button" className="power" aria-pressed={isOn} onClick={() => save({ ...routing, active: isOn ? null : flow.id })}>
              {isOn ? text.flowOn : text.flowOff}
            </button>
            <button type="button" onClick={() => save({ ...routing, flows: routing.flows.filter((item) => item !== flow) })}>
              {text.removeFlow}
            </button>
          </div>
          <Pools flow={flow} state={state} text={text} onChange={update} onConnect={onConnect} />
        </>
      )}
      <Tasks state={state} text={text} lang={lang} />
      <RouterStats state={state} text={text} lang={lang} />
    </div>
  );
}

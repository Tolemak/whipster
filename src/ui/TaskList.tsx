import { useEffect, useState, type ReactNode } from "react";
import { PRESETS } from "../core/flow.ts";
import { canOverride, isOpen, OVERRIDE_LIMIT, TEXT_LIMIT, type CheckFailure, type RouterTask } from "../core/ledger.ts";
import { isWaiting, startOf, type Family } from "../core/live.ts";
import { CLIENT_NAMES, SOURCE_NAMES, type Lang, type Messages } from "../i18n.ts";
import { duration } from "./duration.ts";
import { projectName } from "./folder.ts";
import { PagedList } from "./PagedList.tsx";
import { titleOf } from "./title.ts";
import "./TaskList.css";

interface Words {
  readonly text: Messages;
  readonly lang: Lang;
}

interface TaskProps extends Words {
  readonly task: RouterTask;
  readonly decides?: boolean;
  readonly children?: ReactNode;
}

interface Props extends Words {
  readonly families: readonly Family[];
  readonly decides?: boolean;
}

function detailsOf(task: RouterTask, text: Messages, lang: Lang): string {
  const spent = task.endedAt === null ? [] : [duration(task.endedAt - task.sentAt)];
  const tokens = task.tokens === null ? [] : [text.tokenCount(new Intl.NumberFormat(lang, { notation: "compact" }).format(task.tokens))];
  const reason = task.stopReason ?? task.failure;
  const failure = reason === null ? [] : [reason === "permission" || reason === "max-turns" || reason === "no-report" ? text.stops[reason] : text.failures[reason]];
  const decision = task.decision === null ? [] : [task.override === undefined ? text.decisions[task.decision] : text.overridden];
  const place = [task.role, projectName(task)].filter((part) => part !== "");
  return ["", ...spent, ...tokens, ...failure, ...decision, ...place].join(" · ");
}

function blockedBy(task: RouterTask, text: Messages): string {
  if (task.failure === null) {
    return text.acceptStale;
  }
  if (task.stopReason === "no-report") {
    return text.acceptUnknown;
  }
  if (task.failure === "check-not-run") {
    return text.acceptNotRun;
  }
  if (task.failure === "check-timeout") {
    return text.acceptTimedOut;
  }
  return canOverride(task) ? text.acceptFailed : text.acceptBlocked;
}

function Decision({ task, text }: { readonly task: RouterTask; readonly text: Messages }) {
  const { id } = task;
  const isChecked = task.failure === null && task.isStale !== true;
  const mayOverride = canOverride(task);
  const [notes, setNotes] = useState("");
  const { length } = notes.trim();
  const isEmpty = length === 0;
  const isLongReason = mayOverride && length > OVERRIDE_LIMIT;
  const isLong = length > TEXT_LIMIT;
  const hint = mayOverride ? text.notesOrReason : text.notes;
  return (
    <span className="decide">
      {mayOverride ? (
        <button type="button" disabled={isEmpty || isLongReason} onClick={() => void window.whipster.decideChange(id, "accept", notes)}>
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
      <input aria-label={hint} placeholder={hint} value={notes} onChange={(event) => setNotes(event.target.value)} />
      <button type="button" disabled={isEmpty || isLong} onClick={() => void window.whipster.decideChange(id, "redo", notes)}>
        {text.sendBack}
      </button>
      {isLong && <small role="alert">{text.notesTooLong(length, TEXT_LIMIT)}</small>}
      {isLongReason && !isLong && <small role="alert">{text.reasonTooLong(length, OVERRIDE_LIMIT)}</small>}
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

function Elapsed({ since }: { readonly since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <time>{duration(Math.max(0, now - since))}</time>;
}

function Progress({ task, text }: { readonly task: RouterTask; readonly text: Messages }) {
  const since = startOf(task);
  if (task.state !== "working" || since === null) {
    return null;
  }
  return (
    <>
      {task.judge !== undefined && ` · ${text.presets.review}: ${CLIENT_NAMES[task.judge.client]}`}
      {" · "}
      <Elapsed since={since} />
    </>
  );
}

function Task({ task, text, lang, decides = false, children }: TaskProps) {
  const title = titleOf(task);
  const preset = PRESETS.find((name) => name === task.kind);
  return (
    <li className={task.state}>
      <b>{task.waitUntil === undefined ? text.taskStates[task.state] : `${text.limitWait} ${new Date(task.waitUntil).toLocaleString(lang)}`}</b>
      {title !== "" && <strong>{title}</strong>}
      <span title={task.cwd}>
        {task.parentId !== null && `${text.partFrom} `}
        {SOURCE_NAMES[task.fromSource]} → {SOURCE_NAMES[task.toSource]} · {preset === undefined ? task.kind : text.presets[preset]}
        <Progress task={task} text={text} />
        {detailsOf(task, text, lang)}
      </span>
      {task.prepare !== undefined && (
        <small>
          {text.prepare}: <code>{task.prepare}</code>
        </small>
      )}
      {decides && isWaiting(task) && <Decision task={task} text={text} />}
      {task.background && isOpen(task) && (
        <button type="button" onClick={() => void window.whipster.cancelTask(task.id)}>
          {text.stop}
        </button>
      )}
      {task.text !== "" && (
        <details className="order">
          <summary>{text.fullTask}</summary>
          <pre>{task.text}</pre>
        </details>
      )}
      {task.checkFailure !== undefined && <FailedCheck failure={task.checkFailure} text={text} />}
      {task.result !== "" && (
        <details className="report">
          <summary>{text.report}</summary>
          <pre>{[task.result, task.place, task.earlier].filter(Boolean).join("\n\n")}</pre>
        </details>
      )}
      {children}
    </li>
  );
}

function Parts({ parts, text, lang }: Words & { readonly parts: readonly RouterTask[] }) {
  return (
    <ul className="parts">
      {parts.map((part) => (
        <Task key={part.id} task={part} text={text} lang={lang} />
      ))}
    </ul>
  );
}

export function TaskList({ families, text, lang, decides = false }: Props) {
  const items = families.map(({ root, live, ended }) => (
    <Task key={root.id} task={root} text={text} lang={lang} decides={decides}>
      {live.length > 0 && <Parts parts={live} text={text} lang={lang} />}
      {ended.length > 0 && (
        <details className="ended">
          <summary>
            {text.endedParts}: {ended.length}
          </summary>
          <Parts parts={ended} text={text} lang={lang} />
        </details>
      )}
    </Task>
  ));
  if (decides) {
    return items.length > 0 && <ul className="tasks">{items}</ul>;
  }
  return <PagedList className="tasks" items={items} text={text} />;
}

import { useState } from "react";
import { PRESETS } from "../core/flow.ts";
import { ANSWERS, FAILURES, median, recent, scores } from "../core/history.ts";
import { SOURCES, type AppState } from "../core/types.ts";
import { SOURCE_NAMES, type Lang, type Messages } from "../i18n.ts";
import { duration } from "./duration.ts";

const PERIODS = [7, 30] as const;
const VIEWS = ["source", "pool"] as const;
const SHOWN_KEPT = 5;

interface Props {
  readonly state: AppState;
  readonly text: Messages;
  readonly lang: Lang;
}

function nameOf(name: string, text: Messages): string {
  const source = SOURCES.find((item) => item === name);
  const preset = PRESETS.find((item) => item === name);
  return source === undefined ? (preset === undefined ? name : text.presets[preset]) : SOURCE_NAMES[source];
}

export function RouterStats({ state, text, lang }: Props) {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(7);
  const [view, setView] = useState<(typeof VIEWS)[number]>("source");
  const [now] = useState(() => Date.now());
  const history = recent(state.history, now, days);
  const compact = new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 });
  const reasons = FAILURES.map((failure) => ({ failure, count: history.runs.filter((run) => run.failure === failure).length })).filter(
    ({ count }) => count > 0,
  );
  return (
    <section className="card stats">
      <header>
        <h2>{text.results}</h2>
        <span>
          {VIEWS.map((item) => (
            <button key={item} type="button" aria-pressed={item === view} onClick={() => setView(item)}>
              {text.views[item]}
            </button>
          ))}
        </span>
        <span>
          {PERIODS.map((item) => (
            <button key={item} type="button" aria-pressed={item === days} onClick={() => setDays(item)}>
              {text.periods[item]}
            </button>
          ))}
        </span>
      </header>
      {history.runs.length === 0 ? (
        <p>{text.noResults}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{text.views[view]}</th>
              <th>{text.finished}</th>
              <th>{text.acceptedChanges}</th>
              <th>{text.medianTime}</th>
              <th>{text.tokensPerTask}</th>
              <th>{text.takenOver}</th>
            </tr>
          </thead>
          <tbody>
            {scores(history, view).map((score) => (
              <tr key={score.name}>
                <td>{nameOf(score.name, text)}</td>
                <td>
                  {score.done}/{score.runs}
                </td>
                <td>{score.decided === 0 ? "—" : `${score.accepted}/${score.decided}`}</td>
                <td>{duration(score.ms)}</td>
                <td>{score.tokens === null ? "—" : compact.format(score.tokens)}</td>
                <td>{score.moved}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {reasons.length > 0 && (
        <p className="hint">
          {text.notFinished}: {reasons.map(({ failure, count }) => `${text.failures[failure]} ${count}`).join(", ")}
        </p>
      )}
      {history.answers.length > 0 && (
        <p className="hint">
          {text.yourAnswers}:{" "}
          {ANSWERS.map((answer) => `${text.answers[answer]} ${history.answers.filter((item) => item.answer === answer).length}`).join(", ")}.{" "}
          {text.medianWait}: {duration(median(history.answers.map(({ ms }) => ms)))}
        </p>
      )}
      {history.kept.length > 0 && (
        <details className="hint">
          <summary>
            {text.keptLocal}: {history.kept.length}
          </summary>
          <ul>
            {history.kept
              .toReversed()
              .slice(0, SHOWN_KEPT)
              .map(({ at, source, reason }) => (
                <li key={`${at}:${source}`}>
                  {new Date(at).toLocaleString(lang)} · {SOURCE_NAMES[source]}: {reason}
                </li>
              ))}
          </ul>
        </details>
      )}
    </section>
  );
}

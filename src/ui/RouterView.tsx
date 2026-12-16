import { useState } from "react";
import { PRESETS, type Flow, type Routing } from "../core/flow.ts";
import { clientOf } from "../core/limits.ts";
import { SOURCES, type AppState } from "../core/types.ts";
import { SOURCE_NAMES, type Messages } from "../i18n.ts";
import { Pools } from "./Pools.tsx";
import "./RouterView.css";

interface Props {
  readonly state: AppState;
  readonly text: Messages;
}

interface ViewProps extends Props {
  readonly onConnect: () => void;
}

const SHOWN_TASKS = 8;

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
    pools: [{ id: crypto.randomUUID(), name: "tests", providers, pick: "order", ask: true, background: true, shared: false }],
  };
}

function Tasks({ state, text }: Props) {
  return (
    <section className="card tasks">
      <h2>{text.routed}</h2>
      {state.tasks.length === 0 && <p>{text.noTasks}</p>}
      <ul>
        {state.tasks
          .toReversed()
          .slice(0, SHOWN_TASKS)
          .map((task) => {
            const preset = PRESETS.find((name) => name === task.kind);
            return (
              <li key={task.id} className={task.state}>
                <b>{text.taskStates[task.state]}</b>
                <span>
                  {SOURCE_NAMES[task.fromSource]} → {SOURCE_NAMES[task.toSource]} ·{" "}
                  {preset === undefined ? task.kind : text.presets[preset]}
                </span>
                {task.background && task.state === "working" && (
                  <button type="button" onClick={() => void window.whipster.cancelTask(task.id)}>
                    {text.stop}
                  </button>
                )}
                <small>{task.text}</small>
                {task.result !== "" && (
                  <details>
                    <summary>{text.report}</summary>
                    <pre>{task.result}</pre>
                  </details>
                )}
              </li>
            );
          })}
      </ul>
    </section>
  );
}

export function RouterView({ state, text, onConnect }: ViewProps) {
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
      <Tasks state={state} text={text} />
    </div>
  );
}

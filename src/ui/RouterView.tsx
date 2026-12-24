import { useState } from "react";
import type { Flow, Routing } from "../core/flow.ts";
import { clientOf } from "../core/limits.ts";
import { SOURCES, type AppState } from "../core/types.ts";
import type { Messages } from "../i18n.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { saveOnEnter } from "./enter.ts";
import { Pools } from "./Pools.tsx";
import { Suggestion } from "./Suggestion.tsx";
import "./RouterView.css";

interface Props {
  readonly state: AppState;
  readonly text: Messages;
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

export function RouterView({ state, text, onConnect }: Props) {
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
      <div className="flows">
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
              onKeyDown={saveOnEnter}
              onBlur={(event) => update({ ...flow, name: event.target.value })}
            />
            <button type="button" className="power" aria-pressed={isOn} onClick={() => save({ ...routing, active: isOn ? null : flow.id })}>
              {isOn ? text.flowOn : text.flowOff}
            </button>
            <ConfirmButton
              key={flow.id}
              name={flow.name}
              text={text}
              onConfirm={() => save({ ...routing, flows: routing.flows.filter((item) => item !== flow) })}
            />
          </div>
          <Pools key={flow.id} flow={flow} state={state} text={text} onChange={update} onConnect={onConnect} />
        </>
      )}
      <Suggestion state={state} text={text} onUse={setPicked} />
    </div>
  );
}

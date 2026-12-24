import { PRESETS, suggestFlow } from "../core/flow.ts";
import type { AppState } from "../core/types.ts";
import { SOURCE_NAMES, type Messages } from "../i18n.ts";

interface Props {
  readonly state: AppState;
  readonly text: Messages;
  readonly onUse: (id: string) => void;
}

export function Suggestion({ state, text, onUse }: Props) {
  const flow = suggestFlow(state.connected, state.sessions.map(({ source }) => source), text.suggested);
  const labelOf = (name: string) => text.presets[PRESETS.find((item) => item === name) ?? "code"];
  if (flow === null) {
    return null;
  }
  const use = () => {
    const added = { ...flow, id: crypto.randomUUID() };
    onUse(added.id);
    void window.whipster.saveRouting({ ...state.routing, flows: [...state.routing.flows, added], active: added.id });
  };
  return (
    <section className="card suggestion">
      <h2>{text.suggestion}</h2>
      <p>{text.suggestionHint(SOURCE_NAMES[flow.main])}</p>
      <ul>
        {flow.pools.map((pool) => (
          <li key={pool.id}>
            <strong>{labelOf(pool.name)}</strong>: {pool.providers.map((source) => SOURCE_NAMES[source]).join(" → ")}
            <small> {text.bySmart}, {pool.ask ? text.asks : text.free}</small>
          </li>
        ))}
      </ul>
      <button type="button" onClick={use}>
        {text.useSuggestion}
      </button>
    </section>
  );
}

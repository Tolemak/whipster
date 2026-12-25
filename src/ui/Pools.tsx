import { useEffect, useState, type DragEvent } from "react";
import { choiceOf, DECIDERS, DIFFICULTIES, EFFORTS, PICKS, PRESETS, isUsable, preferred, type Decider, type Difficulty, type Flow, type Pick, type Pool } from "../core/flow.ts";
import { trustIn } from "../core/history.ts";
import { clientOf, remainingOf } from "../core/limits.ts";
import { CLIENTS, SOURCES, type AppState, type Source } from "../core/types.ts";
import { SOURCE_NAMES, type Messages } from "../i18n.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { saveOnEnter } from "./enter.ts";

interface Props {
  readonly flow: Flow;
  readonly state: AppState;
  readonly text: Messages;
  readonly onChange: (flow: Flow) => void;
  readonly onConnect: () => void;
}

interface Held {
  readonly source: Source;
  readonly pool: string | null;
}

function labelOf(name: string, text: Messages): string {
  const preset = PRESETS.find((item) => item === name);
  return preset === undefined ? name : text.presets[preset];
}

function place(providers: readonly Source[], source: Source, before: Source | null): readonly Source[] {
  if (source === before) {
    return providers;
  }
  const others = providers.filter((item) => item !== source);
  const index = before === null ? others.length : others.indexOf(before);
  return others.toSpliced(index, 0, source);
}

function emptyPool(name: string): Pool {
  return { id: crypto.randomUUID(), name, providers: [], pick: "smart", ask: true, background: true, shared: false, delegate: false, decider: "lead", models: {} };
}

function deciderName(decider: Decider, text: Messages): string {
  return decider === "lead" || decider === "user" ? text.deciders[decider] : SOURCE_NAMES[decider];
}

const MODEL_HINTS: Readonly<Record<string, readonly string[]>> = {
  claude: ["haiku", "sonnet", "opus"],
};

function withChoice(pool: Pool, source: Source, level: Difficulty, next: { model?: string; effort?: string }): Pool["models"] {
  const tiers = pool.models[source] ?? {};
  const choice = choiceOf({ ...tiers[level], ...next });
  const { [level]: _old, ...others } = tiers;
  const kept = choice === null ? others : { ...others, [level]: choice };
  const { [source]: _tiers, ...rest } = pool.models;
  return Object.keys(kept).length === 0 ? rest : { ...rest, [source]: kept };
}

function freeName(pools: readonly Pool[], base: string): string {
  const taken = new Set(pools.map(({ name }) => name.toLowerCase()));
  const names = [base, ...pools.map((_, index) => `${base} ${index + 2}`)];
  return names.find((name) => !taken.has(name.toLowerCase())) ?? base;
}

const MINUTE_MS = 60_000;

export function Pools({ flow, state, text, onChange, onConnect }: Props) {
  const [held, setHeld] = useState<Held | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  const { limits, routing, connected } = state;
  const available = SOURCES.filter((source) => connected[clientOf(source)]);
  const picks: Readonly<Record<Pick, string>> = { smart: text.bySmart, limit: text.byLimit, order: text.byOrder };
  const leads = SOURCES.filter((source) => source === flow.main || available.includes(source));

  const change = (pool: Pool, next: Partial<Pool>) =>
    onChange({ ...flow, pools: flow.pools.map((item) => (item.id === pool.id ? { ...pool, ...next } : item)) });
  const choose = (pool: Pool, source: Source, level: Difficulty, next: { model?: string; effort?: string }) =>
    change(pool, { models: withChoice(pool, source, level, next) });
  const put = (pool: Pool, source: Source, before: Source | null) =>
    change(pool, { providers: place(pool.providers, source, before) });
  const rename = (pool: Pool, value: string) => {
    const name = value.trim();
    const isTaken = flow.pools.some((item) => item.id !== pool.id && labelOf(item.name, text).toLowerCase() === name.toLowerCase());
    if (name !== "" && name !== labelOf(pool.name, text) && !isTaken) {
      change(pool, { name });
    }
  };
  const lift = (event: DragEvent, source: Source, pool: string | null) => {
    event.dataTransfer.setData("text/plain", source);
    setHeld({ source, pool });
  };
  const release = () => {
    setHeld(null);
    setOver(null);
  };
  const drop = (event: DragEvent, pool: Pool, before: Source | null) => {
    event.preventDefault();
    event.stopPropagation();
    if (held !== null) {
      put(pool, held.source, before);
    }
    release();
  };

  const provider = (source: Source, pool: Pool, index: number) => {
    const left = remainingOf(limits, clientOf(source));
    const isConnected = available.includes(source);
    const off = !isConnected || !isUsable(source, routing, limits);
    const position = pool.providers.indexOf(source);
    const limit = left === null ? text.unknown : `${left}%`;
    return (
      <li
        key={source}
        className={`provider ${source.split("-")[0]}${off ? " off" : ""}`}
        draggable
        onDragStart={(event) => lift(event, source, pool.id)}
        onDragEnd={release}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => drop(event, pool, source)}
      >
        <b>{index + 1}</b>
        <span>
          {SOURCE_NAMES[source]}
          <small>{isConnected ? limit : text.notConnected}</small>
          <meter min={0} max={100} value={left ?? 0} aria-label={text.limits} />
        </span>
        {pool.pick === "order" && position > 0 && (
          <button
            type="button"
            aria-label={`${text.earlier}: ${SOURCE_NAMES[source]}`}
            onClick={() => put(pool, source, pool.providers[position - 1] ?? null)}
          >
            ‹
          </button>
        )}
        <button
          type="button"
          aria-label={`${text.remove}: ${SOURCE_NAMES[source]}`}
          onClick={() => change(pool, { providers: pool.providers.filter((item) => item !== source) })}
        >
          ×
        </button>
      </li>
    );
  };

  return (
    <section className="pools">
      <div className="agents">
        <label>
          {text.lead}
          <select value={flow.main} onChange={(event) => onChange({ ...flow, main: event.target.value as Source })}>
            {leads.map((source) => (
              <option key={source} value={source}>
                {SOURCE_NAMES[source]}
              </option>
            ))}
          </select>
        </label>
        {available.filter((source) => source !== flow.main).map((source) => (
          <span
            key={source}
            className={`provider ${source.split("-")[0]}`}
            draggable
            onDragStart={(event) => lift(event, source, null)}
            onDragEnd={release}
          >
            {SOURCE_NAMES[source]}
          </span>
        ))}
        {CLIENTS.some((client) => !connected[client]) && (
          <button type="button" className="add" onClick={onConnect}>
            + {text.connectMore}
          </button>
        )}
      </div>
      <p className="hint">{text.poolHint}</p>
      {flow.pools.map((pool) => {
        const free = available.filter((source) => !pool.providers.includes(source) && source !== flow.main);
        return (
          <article
            key={pool.id}
            className={`pool${over === pool.id ? " over" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(pool.id);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(event) => drop(event, pool, null)}
          >
            <header>
              <input
                key={labelOf(pool.name, text)}
                aria-label={text.poolName}
                defaultValue={labelOf(pool.name, text)}
                maxLength={40}
                onKeyDown={saveOnEnter}
                onBlur={(event) => rename(pool, event.target.value)}
              />
              <button
                type="button"
                title={pool.pick === "smart" ? text.bySmartHint : undefined}
                onClick={() => change(pool, { pick: PICKS[(PICKS.indexOf(pool.pick) + 1) % PICKS.length] ?? "smart" })}
              >
                {picks[pool.pick]}
              </button>
              <button
                type="button"
                title={pool.background ? text.backgroundHint : text.openHint}
                onClick={() => change(pool, { background: !pool.background })}
              >
                {pool.background ? text.background : text.openSession}
              </button>
              <button type="button" aria-pressed={pool.ask} onClick={() => change(pool, { ask: !pool.ask })}>
                {pool.ask ? text.asks : text.free}
              </button>
              <ConfirmButton
                short
                name={labelOf(pool.name, text)}
                text={text}
                onConfirm={() => onChange({ ...flow, pools: flow.pools.filter((item) => item.id !== pool.id) })}
              />
            </header>
            <ol>
              {preferred(pool, routing, limits, (source) => trustIn(state.history, pool.name, source), now).map((source, index) => provider(source, pool, index))}
              {pool.providers.length === 0 && <li className="drop">{text.dropHere}</li>}
              {free.length > 0 && (
                <li>
                  <select aria-label={text.addProvider} value="" onChange={(event) => put(pool, event.target.value as Source, null)}>
                    <option value="">{text.addProvider}</option>
                    {free.map((source) => (
                      <option key={source} value={source}>
                        {SOURCE_NAMES[source]}
                      </option>
                    ))}
                  </select>
                </li>
              )}
            </ol>
            <label className="inline">
              <input type="checkbox" checked={pool.shared} onChange={(event) => change(pool, { shared: event.target.checked })} />
              {text.shared}
            </label>
            {pool.background && (
              <>
                <label className="inline">
                  <input type="checkbox" checked={pool.delegate} onChange={(event) => change(pool, { delegate: event.target.checked })} />
                  {text.delegate}
                </label>
                <p className="hint">{text.delegateHint}</p>
              </>
            )}
            {pool.background && (
              <label className="inline" title={text.deciderHint}>
                {text.decider}
                <select value={pool.decider} onChange={(event) => change(pool, { decider: event.target.value as Decider })}>
                  {DECIDERS.filter((item) => item === "lead" || item === "user" || item === pool.decider || (available.includes(item) && item !== flow.main)).map((item) => (
                    <option key={item} value={item}>
                      {deciderName(item, text)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {pool.background && pool.providers.length > 0 && (
              <details className="models">
                <summary>{text.models}</summary>
                <p className="hint">{text.modelsHint}</p>
                {pool.providers.map((source) => (
                  <fieldset key={source}>
                    <legend>{SOURCE_NAMES[source]}</legend>
                    {DIFFICULTIES.map((level) => {
                      const tier = pool.models[source]?.[level];
                      const name = `${SOURCE_NAMES[source]}, ${text.difficulty[level]}`;
                      return (
                        <label key={level}>
                          <span>{text.difficulty[level]}</span>
                          <input
                            key={tier?.model ?? ""}
                            aria-label={`${text.model}: ${name}`}
                            list={`models-${clientOf(source)}`}
                            defaultValue={tier?.model ?? ""}
                            placeholder={text.defaultModel}
                            maxLength={80}
                            onBlur={(event) => choose(pool, source, level, { model: event.target.value })}
                          />
                          {source !== "opencode" && (
                            <select
                              aria-label={`${text.effort}: ${name}`}
                              value={tier?.effort ?? ""}
                              onChange={(event) => choose(pool, source, level, { effort: event.target.value })}
                            >
                              <option value="">{text.defaultEffort}</option>
                              {EFFORTS.map((effort) => (
                                <option key={effort} value={effort}>
                                  {effort}
                                </option>
                              ))}
                            </select>
                          )}
                        </label>
                      );
                    })}
                  </fieldset>
                ))}
              </details>
            )}
          </article>
        );
      })}
      {CLIENTS.map((client) => (
        <datalist key={client} id={`models-${client}`}>
          {(MODEL_HINTS[client] ?? []).map((model) => (
            <option key={model} value={model} />
          ))}
        </datalist>
      ))}
      <div className="toolbar">
        {PRESETS.filter((preset) => !flow.pools.some(({ name }) => name === preset)).map((preset) => (
          <button key={preset} type="button" className="add" onClick={() => onChange({ ...flow, pools: [...flow.pools, emptyPool(preset)] })}>
            + {text.presets[preset]}
          </button>
        ))}
        <button
          type="button"
          className="add"
          onClick={() => onChange({ ...flow, pools: [...flow.pools, emptyPool(freeName(flow.pools, text.newPool))] })}
        >
          + {text.newPool}
        </button>
      </div>
    </section>
  );
}

import { useEffect, useState } from "react";
import { percent, typedReading, type LimitWindow } from "../core/limits.ts";
import type { Routing } from "../core/flow.ts";
import { CLIENTS, type AppState, type Client } from "../core/types.ts";
import { dayOf, totalsOf, type UsageReport, type UsageRow } from "../core/usage.ts";
import { CLIENT_NAMES, type Lang, type Messages } from "../i18n.ts";
import { RouterStats } from "./RouterStats.tsx";
import "./UsageView.css";

interface Props {
  readonly state: AppState;
  readonly text: Messages;
  readonly lang: Lang;
}

const PERIODS = [1, 7, 30, 0] as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;
const REFRESH_MS = 5 * MINUTE_MS;
const LOW = 10;

type Measure = "cost" | "tokens";

interface Result {
  readonly report: UsageReport | null;
  readonly failed: boolean;
}

function save(routing: Routing): void {
  void window.whipster.saveRouting(routing);
}

function numberFrom(value: string): number | null {
  return value.trim() === "" ? null : percent(Number(value));
}

function readingNow(value: number) {
  return typedReading(value, Date.now());
}

function lastDays(count: number): readonly string[] {
  const noon = new Date().setHours(12, 0, 0, 0);
  return Array.from({ length: count }, (_, index) => dayOf(noon - (count - 1 - index) * DAY_MS));
}

function spanOf(rows: readonly UsageRow[]): number {
  const [first] = rows.map(({ day }) => day).toSorted();
  if (first === undefined) {
    return 1;
  }
  const noon = new Date().setHours(12, 0, 0, 0);
  return Math.max(1, Math.round((noon - new Date(`${first}T12:00:00`).getTime()) / DAY_MS) + 1);
}

function timeBetween(from: number, to: number): string {
  const minutes = Math.max(0, Math.round((to - from) / MINUTE_MS));
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60)];
  return days > 0 ? `${days} d ${hours} h` : `${hours} h ${minutes % 60} min`;
}

function Window({ window: item, text }: { window: LimitWindow; text: Messages }) {
  const label = new Map([["session", text.sessionWindow], ["week", text.weekWindow], ["month", text.monthWindow]]).get(item.label) ?? item.label;
  const [now] = useState(() => Date.now());
  return (
    <div className={`window${item.remaining <= LOW ? " low" : ""}`}>
      <span>{label}</span>
      <i>
        <b style={{ width: `${item.remaining}%` }} />
      </i>
      <strong>{text.left(item.remaining)}</strong>
      <small>{item.resetsAt !== null && `↻ ${timeBetween(now, item.resetsAt)}`}</small>
    </div>
  );
}

function Age({ at, isUsed, text }: { readonly at: number; readonly isUsed: boolean; readonly text: Messages }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  const time = timeBetween(at, now);
  return <small className="age">{isUsed ? text.readAgo(time) : text.readTooOld(time)}</small>;
}

function Accounts({ state, text }: Omit<Props, "lang">) {
  const { limits, readings, routing } = state;
  const [busy, setBusy] = useState(false);
  const type = (client: Client, value: string) => {
    const remaining = numberFrom(value);
    const { [client]: _old, ...others } = routing.typed;
    save({ ...routing, typed: remaining === null ? others : { ...others, [client]: readingNow(remaining) } });
  };
  const keep = (client: Client, input: HTMLInputElement) => {
    const kept = numberFrom(input.value);
    const { [client]: _old, ...others } = routing.weekReserve;
    if (kept !== null || (input.value.trim() === "" && !input.validity.badInput)) {
      save({ ...routing, weekReserve: kept === null ? others : { ...others, [client]: kept } });
    } else {
      input.value = input.defaultValue;
    }
  };
  const expire = (input: HTMLInputElement) => {
    const hours = Number(input.value);
    if (hours >= 0 && !input.validity.badInput) {
      save({ ...routing, expiringHours: hours });
    } else {
      input.value = input.defaultValue;
    }
  };
  const pause = (client: Client) => {
    const paused = routing.paused.includes(client)
      ? routing.paused.filter((item) => item !== client)
      : [...routing.paused, client];
    save({ ...routing, paused });
  };
  const refresh = async () => {
    setBusy(true);
    await window.whipster.refreshLimits();
    setBusy(false);
  };
  return (
    <section className="card limits">
      <header>
        <h2>{text.limits}</h2>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          {busy ? text.refreshing : text.refresh}
        </button>
      </header>
      <ul>
        {CLIENTS.filter((client) => state.connected[client]).map((client) => {
          const limit = limits[client];
          const reading = readings[client];
          const off = routing.paused.includes(client);
          return (
            <li key={client} className={off ? "off" : ""}>
              <strong className="account">{CLIENT_NAMES[client]}</strong>
              <div>
                {reading?.windows.map((item) => (
                  <Window key={`${item.label}:${item.resetsAt}`} window={item} text={text} />
                ))}
                {reading !== undefined && <Age at={reading.at} isUsed={limit !== null && !limit.typed} text={text} />}
                {(limit === null || limit.typed) && (
                  <label className="inline">
                    {text.typeLimit}
                    <input
                      key={limit?.remaining}
                      type="number"
                      min={0}
                      max={100}
                      placeholder="?"
                      aria-label={`${text.typeLimit}: ${CLIENT_NAMES[client]}`}
                      defaultValue={limit?.remaining}
                      onBlur={(event) => event.target.value !== event.target.defaultValue && type(client, event.target.value)}
                    />
                  </label>
                )}
                {client !== "opencode" && (
                  <label className="inline">
                    {text.weekReserve}
                    <input
                      key={routing.weekReserve[client]}
                      type="number"
                      min={0}
                      max={100}
                      aria-label={`${text.weekReserve}: ${CLIENT_NAMES[client]}`}
                      defaultValue={routing.weekReserve[client]}
                      onBlur={(event) => event.target.value !== event.target.defaultValue && keep(client, event.target)}
                    />
                  </label>
                )}
              </div>
              <button type="button" aria-pressed={off} title={text.pauseHint} onClick={() => pause(client)}>
                {off ? text.paused : text.pause}
              </button>
            </li>
          );
        })}
      </ul>
      <label className="inline">
        {text.reserve}
        <input
          key={routing.reserve}
          type="number"
          min={0}
          max={100}
          defaultValue={routing.reserve}
          onBlur={(event) => save({ ...routing, reserve: numberFrom(event.target.value) ?? routing.reserve })}
        />
      </label>
      <label className="inline">
        {text.expiringHours}
        <input
          key={routing.expiringHours}
          type="number"
          min={0}
          step="any"
          aria-label={text.expiringHours}
          defaultValue={routing.expiringHours}
          onBlur={(event) => event.target.value !== event.target.defaultValue && expire(event.target)}
        />
      </label>
      <p className="hint">{text.limitsHint}</p>
    </section>
  );
}

function Chart({ rows, days, measure, format, lang }: {
  readonly rows: readonly UsageRow[];
  readonly days: readonly string[];
  readonly measure: Measure;
  readonly format: (value: number) => string;
  readonly lang: Lang;
}) {
  const bars = days.map((day) => ({ day, totals: totalsOf(rows.filter((row) => row.day === day)) }));
  const top = Math.max(...bars.map(({ totals }) => totals[measure]), 0);
  const name = (day: string) => new Date(`${day}T12:00`).toLocaleDateString(lang, { day: "numeric", month: "numeric" });
  const every = Math.ceil(days.length / 10);
  return (
    <div className="chart">
      <div className="axis" aria-hidden="true">
        <span>{format(top)}</span>
        <span>{format(top / 2)}</span>
        <span>{format(0)}</span>
      </div>
      <ul>
        {bars.map(({ day, totals }, index) => (
          <li key={day} tabIndex={0} aria-label={`${name(day)}: ${format(totals[measure])}`}>
            <b style={{ height: top === 0 ? 0 : `${(totals[measure] / top) * 100}%` }} />
            <small>{(days.length - 1 - index) % every === 0 && name(day)}</small>
            <span className="tip">
              {name(day)}
              <strong>{format(totals[measure])}</strong>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function useUsage() {
  const [result, setResult] = useState<Result>({ report: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let isRunning = false;
    const load = async () => {
      if (isRunning) {
        return;
      }
      isRunning = true;
      const next = await window.whipster.getUsage().catch(() => null);
      isRunning = false;
      if (live) {
        setResult(({ report }) => ({ report: next ?? report, failed: next === null }));
      }
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [attempt]);
  const retry = () => {
    setResult(({ report }) => ({ report, failed: false }));
    setAttempt((count) => count + 1);
  };
  return { ...result, retry };
}

export function UsageView({ state, text, lang }: Props) {
  const { report, failed, retry } = useUsage();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(7);
  const [client, setClient] = useState<Client | null>(null);
  const [measure, setMeasure] = useState<Measure>("cost");

  const compact = new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 });
  const money = new Intl.NumberFormat(lang, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  const format = (value: number) => (measure === "cost" ? money : compact).format(value);
  const all = report?.rows ?? [];
  const days = lastDays(period === 0 ? spanOf(all) : period);
  const rows = all.filter((row) => days.includes(row.day) && (client === null || row.client === client));
  const totals = totalsOf(rows);
  const models = Array.from(new Set(rows.map(({ model }) => model)), (model) => {
    const own = rows.filter((row) => row.model === model);
    return { model, client: own[0]?.client ?? "claude", priced: own.some(({ cost }) => cost !== null), ...totalsOf(own) };
  }).toSorted((a, b) => b.cost - a.cost || b.tokens - a.tokens);

  return (
    <div className="usage">
      <Accounts state={state} text={text} />
      <section className="card spent">
        <header>
          <h2>{text.usage}</h2>
          <span>
            {PERIODS.map((item) => (
              <button key={item} type="button" aria-pressed={item === period} onClick={() => setPeriod(item)}>
                {text.periods[item]}
              </button>
            ))}
          </span>
          <span>
            {[null, ...new Set(all.map((row) => row.client))].map((item) => (
              <button key={item} type="button" aria-pressed={item === client} onClick={() => setClient(item)}>
                {item === null ? text.allTools : CLIENT_NAMES[item]}
              </button>
            ))}
          </span>
        </header>
        {failed && (
          <div className="problem" role="alert">
            <p>{text.usageProblem}</p>
            <button type="button" onClick={retry}>
              {text.retry}
            </button>
          </div>
        )}
        {report === null ? (
          !failed && <p>{text.counting}</p>
        ) : (
          <>
            <dl>
              <button type="button" aria-pressed={measure === "cost"} onClick={() => setMeasure("cost")}>
                <dt>{text.cost}</dt>
                <dd>{money.format(totals.cost)}</dd>
              </button>
              <button type="button" aria-pressed={measure === "tokens"} onClick={() => setMeasure("tokens")}>
                <dt>{text.tokens}</dt>
                <dd>{compact.format(totals.tokens)}</dd>
              </button>
              <div>
                <dt>{text.requests}</dt>
                <dd>{compact.format(totals.requests)}</dd>
              </div>
              <div>
                <dt>{text.cacheHit}</dt>
                <dd>{Math.round(totals.cacheHit * 100)}%</dd>
              </div>
            </dl>
            <Chart rows={rows} days={days} measure={measure} format={format} lang={lang} />
            <table>
              <thead>
                <tr>
                  <th>{text.model}</th>
                  <th>{text.cost}</th>
                  <th>{text.requests}</th>
                  <th>{text.tokens}</th>
                  <th>{text.cacheHit}</th>
                </tr>
              </thead>
              <tbody>
                {models.map((item) => (
                  <tr key={item.model}>
                    <td>
                      {item.model} <small>{CLIENT_NAMES[item.client]}</small>
                    </td>
                    <td>{item.priced ? money.format(item.cost) : "—"}</td>
                    <td>{compact.format(item.requests)}</td>
                    <td>{compact.format(item.tokens)}</td>
                    <td>{Math.round(item.cacheHit * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint">{text.usageHint}</p>
          </>
        )}
      </section>
      <RouterStats state={state} text={text} lang={lang} />
    </div>
  );
}

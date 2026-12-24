import { useCallback, useEffect, useRef, useState } from "react";
import { PRESETS, suggestFlow } from "./core/flow.ts";
import { liveAgents } from "./core/live.ts";
import { CLIENTS, type AppState } from "./core/types.ts";
import { CLIENT_NAMES, initialLang, isLang, MESSAGES, otherLang, SOURCE_NAMES, type Lang, type Messages } from "./i18n.ts";
import { APP_NAME, AUTHOR_URL, LANG_KEY, REPO_URL, THEME_KEY } from "./keys.ts";
import { readStored, writeStored } from "./storage.ts";
import { initialTheme, otherTheme, type Theme } from "./theme.ts";
import type { TolemakLangEvent, TolemakThemeEvent } from "./tolemak-bar/tolemak-bar.ts";
import { ApprovalCard } from "./ui/ApprovalCard.tsx";
import { Overseer, type Hit } from "./ui/Overseer.tsx";
import { RouterView } from "./ui/RouterView.tsx";
import { SessionList } from "./ui/SessionList.tsx";
import { SettingsForm } from "./ui/SettingsForm.tsx";
import { ShiftReport } from "./ui/ShiftReport.tsx";
import { Tabs } from "./ui/Tabs.tsx";
import { UsageView } from "./ui/UsageView.tsx";
import { useAppState } from "./ui/useAppState.ts";
import "./App.css";

const HIT_LASTS_MS = 900;

type TabId = "sessions" | "router" | "usage" | "shift" | "connections" | "settings";

interface ViewProps {
  readonly state: AppState;
  readonly text: Messages;
}

function prefersDark(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
}

function SessionsView({ state, text, hit }: ViewProps & { readonly hit: Hit | null }) {
  const agents = liveAgents(state.sessions, state.tasks);
  return (
    <>
      <div className="agent-counts">
        <output aria-label={text.called}>{text.called}: {agents.called}</output>
        <output aria-label={text.allAgents}>{text.allAgents}: {agents.all}</output>
        <label className="inline" title={text.turboHint}>
          <input
            type="checkbox"
            role="switch"
            checked={state.settings.turbo}
            onChange={(event) => void window.whipster.saveSettings({ ...state.settings, turbo: event.target.checked })}
          />
          Turbo
        </label>
      </div>
      {state.approvals.length > 0 && (
        <section className="approvals">
          <h2>{text.approvals}</h2>
          {state.approvals.map((approval) => (
            <ApprovalCard key={approval.id} approval={approval} text={text} />
          ))}
        </section>
      )}
      {agents.all + agents.inactive.length === 0 ? (
        <p className="empty" data-platform="empty">
          {text.noSessions}
        </p>
      ) : (
        <SessionList state={state} agents={agents} text={text} hit={hit} />
      )}
    </>
  );
}

function Suggestion({ state, text, onUse }: ViewProps & { readonly onUse: () => void }) {
  const flow = suggestFlow(state.connected, state.sessions.map(({ source }) => source), text.suggested);
  const labelOf = (name: string) => text.presets[PRESETS.find((item) => item === name) ?? "code"];
  if (flow === null) {
    return null;
  }
  const use = () => {
    const added = { ...flow, id: crypto.randomUUID() };
    void window.whipster.saveRouting({ ...state.routing, flows: [...state.routing.flows, added], active: added.id });
    onUse();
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

function Connections({ state, text }: ViewProps) {
  return (
    <ul className="connections">
      {CLIENTS.map((client) => (
        <li key={client} data-platform={client}>
          <strong>{CLIENT_NAMES[client]}</strong>
          <button type="button" onClick={() => void window.whipster.setConnected(client, !state.connected[client])}>
            {state.connected[client] ? text.disconnect : text.connect}
          </button>
          {client !== "opencode" && (
            <button type="button" onClick={() => void window.whipster.setRouterConnected(client, !state.routerConnected[client])}>
              {state.routerConnected[client] ? text.routerDisconnect : text.routerConnect}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function App() {
  const [theme, setTheme] = useState<Theme>(() => initialTheme(readStored(THEME_KEY), prefersDark()));
  const [lang, setLang] = useState<Lang>(() => initialLang(readStored(LANG_KEY), navigator.languages));
  const [tab, setTab] = useState<TabId>("sessions");
  const [hit, setHit] = useState<Hit | null>(null);
  const hitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const state = useAppState();
  const text = MESSAGES[lang];
  const onHit = useCallback((next: Hit) => {
    clearTimeout(hitTimer.current);
    setHit(next);
    hitTimer.current = setTimeout(() => setHit(null), HIT_LASTS_MS);
  }, []);

  useEffect(() => () => clearTimeout(hitTimer.current), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writeStored(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    writeStored(LANG_KEY, lang);
  }, [lang]);

  const onBarTheme = (event: TolemakThemeEvent) => {
    event.preventDefault();
    setTheme(event.detail.theme);
  };

  const onBarLang = (event: TolemakLangEvent) => {
    if (isLang(event.detail.lang)) {
      setLang(event.detail.lang);
    }
  };

  const tabs = [
    { id: "sessions", label: text.sessions, badge: state?.approvals.length ?? 0 },
    { id: "router", label: text.router, badge: 0 },
    { id: "usage", label: text.usage, badge: 0 },
    { id: "shift", label: text.shift, badge: 0 },
    { id: "connections", label: text.connections, badge: 0 },
    { id: "settings", label: text.permissions, badge: 0 },
  ] as const;

  return (
    <>
      <main className="app">
        <header>
          <div>
            <h1>Whipster</h1>
            <p>{text.tagline}</p>
          </div>
          <div className="actions">
            <button type="button" onClick={() => setTheme(otherTheme)}>
              {theme === "dark" ? text.toLight : text.toDark}
            </button>
            <button type="button" onClick={() => setLang(otherLang)}>
              {text.switchLang}
            </button>
          </div>
        </header>
        <Tabs<TabId> tabs={tabs} current={tab} onChange={setTab} />
        {state !== null && (
          <div className="panel" id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {tab === "sessions" && <SessionsView state={state} text={text} hit={hit} />}
            {state.configProblem !== null && (
              <p className="problem" role="alert">
                {text.configProblem} {state.configProblem}
              </p>
            )}
            {tab === "router" && <RouterView state={state} text={text} lang={lang} onConnect={() => setTab("connections")} />}
            {tab === "usage" && <UsageView state={state} text={text} lang={lang} />}
            {tab === "shift" && <ShiftReport shift={state.shift} text={text} />}
            {tab === "connections" && (
              <>
                <Connections state={state} text={text} />
                <Suggestion state={state} text={text} onUse={() => setTab("router")} />
              </>
            )}
            {tab === "settings" && <SettingsForm settings={state.settings} text={text} />}
          </div>
        )}
        <footer>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            {text.onGitHub}
          </a>
          {" · "}
          <a href={AUTHOR_URL} target="_blank" rel="noreferrer">
            Tolemak
          </a>
        </footer>
      </main>
      {state !== null && !state.settings.desktop && <Overseer state={state} text={text} onHit={onHit} />}
      <tolemak-bar
        app={APP_NAME}
        langs="pl,en"
        theme-key={THEME_KEY}
        ontolemak-theme={onBarTheme}
        ontolemak-lang={onBarLang}
      >
        <tolemak-field label={text.sessions}>{state?.sessions.filter(({ inactive }) => inactive !== true).length ?? 0}</tolemak-field>
        <tolemak-field label={text.approvals}>{state?.approvals.length ?? 0}</tolemak-field>
      </tolemak-bar>
    </>
  );
}

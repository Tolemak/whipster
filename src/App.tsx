import { useCallback, useEffect, useRef, useState } from "react";
import { waitsForUser } from "./core/live.ts";
import type { AppState } from "./core/types.ts";
import { initialLang, isLang, MESSAGES, type Lang, type Messages } from "./i18n.ts";
import { APP_NAME, AUTHOR_URL, LANG_KEY, REPO_URL, THEME_KEY } from "./keys.ts";
import { readStored, writeStored } from "./storage.ts";
import { initialTheme, type Theme } from "./theme.ts";
import type { TolemakLangEvent, TolemakThemeEvent } from "./tolemak-bar/tolemak-bar.ts";
import { Connections } from "./ui/Connections.tsx";
import { HomeView } from "./ui/HomeView.tsx";
import { Overseer, type Hit } from "./ui/Overseer.tsx";
import { RouterView } from "./ui/RouterView.tsx";
import { SettingsForm } from "./ui/SettingsForm.tsx";
import { Tabs } from "./ui/Tabs.tsx";
import { UsageView } from "./ui/UsageView.tsx";
import { useAppState } from "./ui/useAppState.ts";
import "./App.css";

const HIT_LASTS_MS = 900;

type TabId = "home" | "router" | "usage" | "settings";

interface PanelProps {
  readonly tab: TabId;
  readonly state: AppState;
  readonly text: Messages;
  readonly lang: Lang;
  readonly hit: Hit | null;
  readonly onTab: (tab: TabId) => void;
}

function prefersDark(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
}

function waitingIn(state: AppState | null): number {
  return state === null ? 0 : state.approvals.length + state.tasks.filter((task) => waitsForUser(task, state.routing)).length;
}

function Problem({ text, detail }: { readonly text: string; readonly detail: string | null }) {
  return (
    detail !== null && (
      <p className="problem" role="alert">
        {text} {detail}
      </p>
    )
  );
}

function Panel({ tab, state, text, lang, hit, onTab }: PanelProps) {
  return (
    <>
      <Problem text={text.configProblem} detail={state.configProblem} />
      <Problem text={text.damagedTasks} detail={state.damagedTasks} />
      <Problem text={text.unreadTasks} detail={state.unreadTasks} />
      <Problem text={text.unsavedTasks} detail={state.unsavedTasks} />
      {tab === "home" && <HomeView state={state} text={text} lang={lang} hit={hit} />}
      {tab === "router" && <RouterView state={state} text={text} onConnect={() => onTab("settings")} />}
      {tab === "usage" && <UsageView state={state} text={text} lang={lang} />}
      {tab === "settings" && (
        <>
          <Connections state={state} text={text} />
          <SettingsForm settings={state.settings} text={text} />
        </>
      )}
    </>
  );
}

export function App() {
  const [theme, setTheme] = useState<Theme>(() => initialTheme(readStored(THEME_KEY), prefersDark()));
  const [lang, setLang] = useState<Lang>(() => initialLang(readStored(LANG_KEY), navigator.languages));
  const [tab, setTab] = useState<TabId>("home");
  const [hit, setHit] = useState<Hit | null>(null);
  const hitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const state = useAppState();
  const text = MESSAGES[lang];
  const waiting = waitingIn(state);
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
    { id: "home", label: text.home, badge: waiting },
    { id: "router", label: text.router, badge: 0 },
    { id: "usage", label: text.usageAndResults, badge: 0 },
    { id: "settings", label: text.permissions, badge: 0 },
  ] as const;

  return (
    <>
      <main className="app">
        <header>
          <h1>Whipster</h1>
          <p>{text.tagline}</p>
        </header>
        <Tabs<TabId> tabs={tabs} current={tab} onChange={setTab} />
        <div className="panel" id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {state === null ? (
            <p className="empty" role="status">
              {text.loading}
            </p>
          ) : (
            <Panel tab={tab} state={state} text={text} lang={lang} hit={hit} onTab={setTab} />
          )}
        </div>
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
        <tolemak-field label={text.waiting}>{waiting}</tolemak-field>
      </tolemak-bar>
    </>
  );
}

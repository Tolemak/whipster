import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.tsx";
import type { Hold } from "./core/backlog.ts";
import { parseRouting } from "./core/flow.ts";
import { OVERRIDE_LIMIT, parseTasks, TEXT_LIMIT } from "./core/ledger.ts";
import { currentLimits, READING_FOR_MS } from "./core/limits.ts";
import { parseSettings } from "./core/settings.ts";
import { currentShift } from "./core/shift.ts";
import { dayOf } from "./core/usage.ts";
import type { AppState, Session } from "./core/types.ts";
import { AUTHOR_URL, LANG_KEY, REPO_URL, THEME_KEY } from "./keys.ts";
import type { WhipsterApi } from "./ui/api.ts";
import { DesktopCat } from "./ui/DesktopCat.tsx";
import { HEAD_HEIGHT, Roamer } from "./ui/roamer.ts";

const approval = {
  id: "1",
  sessionId: "claude-desktop:a",
  source: "claude-desktop",
  cwd: "C:/work/shop",
  toolName: "Bash",
  detail: "npm install x",
  handover: false,
  remembers: false,
} as const;

const STATE: AppState = {
  sessions: [
    {
      id: "claude-desktop:a",
      source: "claude-desktop",
      cwd: "C:\\work\\shop",
      state: "waiting",
      tasks: [{ id: "1", text: "t", status: "open" }],
      whips: 2,
      armed: false,
      lastSeen: 2,
      transcript: "",
      quietMinutes: 14,
    },
    { id: "codex:b", source: "codex", cwd: "", state: "working", tasks: [], whips: 0, armed: true, lastSeen: 1, transcript: "", quietMinutes: 0 },
  ],
  approvals: [approval, { ...approval, id: "2" }],
  cracks: 1,
  whipped: null,
  settings: parseSettings({ folders: ["C:/work"] }),
  shift: { ...currentShift({}, Date.now()), whips: 42 },
  connected: { claude: true, codex: false, grok: false, opencode: false },
  routerConnected: { claude: false, codex: true, grok: false, opencode: false },
  routing: parseRouting({}),
  limits: currentLimits({}, {}, 0),
  readings: {},
  tasks: [],
  backlog: [],
  history: { runs: [], decisions: [], answers: [], kept: [] },
  configProblem: null,
  damagedTasks: null,
  unreadTasks: null,
  unsavedTasks: null,
};

let container: HTMLDivElement;
let root: Root;
let push: (state: AppState) => void;
const api = {
  getState: vi.fn<WhipsterApi["getState"]>(() => Promise.resolve(STATE)),
  onState: vi.fn<WhipsterApi["onState"]>((listener) => {
    push = listener;
    return () => {};
  }),
  decide: vi.fn<WhipsterApi["decide"]>(() => Promise.resolve()),
  whip: vi.fn<WhipsterApi["whip"]>(() => Promise.resolve(true)),
  showSession: vi.fn<WhipsterApi["showSession"]>(() => Promise.resolve(true)),
  saveSettings: vi.fn<WhipsterApi["saveSettings"]>(() => Promise.resolve()),
  setConnected: vi.fn<WhipsterApi["setConnected"]>(() => Promise.resolve()),
  setRouterConnected: vi.fn<WhipsterApi["setRouterConnected"]>(() => Promise.resolve()),
  saveRouting: vi.fn<WhipsterApi["saveRouting"]>(() => Promise.resolve()),
  decideChange: vi.fn<WhipsterApi["decideChange"]>(() => Promise.resolve()),
  cancelTask: vi.fn<WhipsterApi["cancelTask"]>(() => Promise.resolve()),
  startSaved: vi.fn<WhipsterApi["startSaved"]>(() => Promise.resolve()),
  removeSaved: vi.fn<WhipsterApi["removeSaved"]>(() => Promise.resolve()),
  openConfig: vi.fn<WhipsterApi["openConfig"]>(() => Promise.resolve()),
  refreshLimits: vi.fn<WhipsterApi["refreshLimits"]>(() => Promise.resolve()),
  getUsage: vi.fn<WhipsterApi["getUsage"]>(() => Promise.resolve({ rows: [], at: 0 })),
  openPanel: vi.fn<WhipsterApi["openPanel"]>(() => Promise.resolve()),
  catchMouse: vi.fn<WhipsterApi["catchMouse"]>(() => Promise.resolve()),
} satisfies WhipsterApi;

async function mount(node: ReactNode): Promise<void> {
  await act(async () => {
    root.render(node);
    await Promise.resolve();
  });
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((element) => element.textContent === label);
  if (found === undefined) {
    throw new Error(`no button "${label}"`);
  }
  return found;
}

const openTab = (label: string) => act(() => button(label).click());

const tellBar = (type: string, detail: object) =>
  act(() => {
    container.querySelector("tolemak-bar")?.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, cancelable: true }));
  });

const speak = (lang: string) => tellBar("tolemak-lang", { lang });

const textOf = (selector: string) => container.querySelector(selector)?.textContent ?? "";

const folded = (title: string) =>
  [...container.querySelectorAll(".folded > .ended")].find((section) => section.querySelector("summary")?.textContent?.startsWith(title));

function write(selector: string, value: string): void {
  const field = container.querySelector<HTMLInputElement>(selector);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function change(selector: string, value: string, type: string): void {
  const field = container.querySelector<HTMLSelectElement | HTMLTextAreaElement>(selector);
  if (field === null) {
    throw new Error(`no ${selector}`);
  }
  act(() => {
    field.value = value;
    field.dispatchEvent(new Event(type, { bubbles: true }));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal("whipster", api);
  localStorage.setItem(THEME_KEY, "dark");
  localStorage.setItem(LANG_KEY, "pl");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("App", () => {
  beforeEach(() => mount(<App />));

  it("links to the project and its author", async () => {
    await mount(<App />);
    const links = [...container.querySelectorAll<HTMLAnchorElement>("footer a")].map(({ href, target }) => [href, target]);
    expect(links).toEqual([
      [REPO_URL, "_blank"],
      [AUTHOR_URL, "_blank"],
    ]);
  });

  it("switches theme and language in one place, the bar", () => {
    expect(container.querySelector(".app > header button")).toBeNull();
    tellBar("tolemak-theme", { theme: "light" });
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    speak("en");
    expect(document.documentElement.lang).toBe("en");
    expect(textOf("#tab-home")).toContain("Dashboard");
    speak("pl");
    speak("xx");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.lang).toBe("pl");
  });

  it("has four tabs and shows the config error above the content of each", () => {
    expect([...container.querySelectorAll('[role="tab"]')].map(({ id }) => id)).toEqual(["tab-home", "tab-router", "tab-usage", "tab-settings"]);
    expect(container.querySelector(".problem")).toBeNull();
    act(() => push({ ...STATE, configProblem: "line 3" }));
    for (const id of ["home", "router", "usage", "settings"]) {
      act(() => container.querySelector<HTMLElement>(`#tab-${id}`)?.click());
      expect(container.querySelector(".panel")?.firstElementChild?.textContent).toContain("line 3");
    }
  });

  it("says in both languages where the damaged tasks are and why tasks are not saved", () => {
    act(() => push({ ...STATE, damagedTasks: "C:/data/kept", unsavedTasks: "disk full" }));
    const problems = () => [...container.querySelectorAll('.problem[role="alert"]')].map(({ textContent }) => textContent);
    expect(problems()).toEqual([expect.stringMatching(/był uszkodzony.+C:\/data\/kept$/u), expect.stringMatching(/Nie udaje się zapisać.+disk full$/u)]);
    speak("en");
    expect(problems()).toEqual([expect.stringMatching(/was damaged.+C:\/data\/kept$/u), expect.stringMatching(/cannot be saved.+disk full$/u)]);
    act(() => push({ ...STATE, unreadTasks: "EBUSY" }));
    expect(problems()).toEqual([expect.stringMatching(/could not be read.+not saved.+left as it is.+EBUSY$/u)]);
    speak("pl");
    expect(problems()).toEqual([expect.stringMatching(/Nie udało się odczytać.+nie są zapisywane.+nietknięty.+EBUSY$/u)]);
  });

  it("orders the dashboard: waiting, at work, folded lists, today", () => {
    expect([...(container.querySelector(".home")?.children ?? [])].map(({ className }) => className)).toEqual(["waiting", "at-work", "folded", "today"]);
  });

  it("says that a session waits for its limit, until when, and when it is back", () => {
    const [first] = STATE.sessions;
    const show = (until: number | null, isBack = false) => {
      act(() => push({ ...STATE, sessions: [{ ...first!, failure: "limit", limit: { since: 0, until, spent: [], isBack, isTold: false } }] }));
      return textOf(".sessions .who em");
    };
    const until = Date.now() + 3_600_000;
    expect(show(until)).toBe(`Czeka na odnowienie limitu do ${new Date(until).toLocaleString("pl")}`);
    expect(show(null)).toBe("limit wyczerpany, czas odnowienia nieznany");
    expect(show(until, true)).toBe("limit odnowiony, czeka na Ciebie");
  });

  it("keeps a running agent visible after its caller closes and removes it when finished", () => {
    const run = {
      id: "1", from: approval.sessionId, fromSource: approval.source, toSource: "grok", cwd: "/src/cart",
      background: true, state: "working", role: "developer", startedAt: Date.now() - 5000,
    };
    const tasks = parseTasks([run, { ...run, id: "2", state: "queued" }]);
    act(() => push({ ...STATE, tasks }));
    const card = container.querySelector('[data-session="claude-desktop:a"]');
    expect(card?.querySelector("output")?.textContent).toBe("Wywołani: 1");
    expect(card?.querySelector(".tasks > li")?.textContent).toMatch(/Claude Desktop → Grok.*5 s · developer · cart/u);
    expect(container.querySelector('.agent-counts output[aria-label="Wszyscy agenci"]')?.textContent).toBe("Wszyscy agenci: 3");
    expect(textOf(".at-work > h3")).toBe("W kolejce: 1");
    expect(container.querySelectorAll(".at-work > .tasks > .queued")).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1000));
    expect(card?.querySelector(".tasks > li")?.textContent).toContain("6 s");
    act(() => push({ ...STATE, sessions: [], tasks }));
    expect(textOf(".at-work > h3")).toBe("Agenci zamkniętych sesji");
    expect(textOf(".at-work > .tasks > .working")).toContain("Claude Desktop → Grok");
    act(() => push({ ...STATE, sessions: [], tasks: parseTasks([{ ...run, state: "done", endedAt: Date.now() }]) }));
    expect(container.querySelector(".at-work .tasks")).toBeNull();
    expect(folded("Zakończone i nieaktywne zadania")?.querySelectorAll(".tasks > li")).toHaveLength(1);
    expect(container.querySelector(".agent-counts")?.textContent).toContain("Wywołani: 0");
  });

  it("shows the live reviewer and its own elapsed time while the author waits for a decision", () => {
    const tasks = parseTasks([{
      id: "1", from: approval.sessionId, fromSource: approval.source, toSource: "codex", cwd: "C:/work/shop",
      background: true, state: "working", decision: "wait", startedAt: null,
    }]);
    const judge = { client: "grok", startedAt: Date.now() - 65000 } as const;
    act(() => push({ ...STATE, tasks: tasks.map((task) => ({ ...task, judge })) }));
    expect(textOf(".sessions .tasks > li")).toMatch(/przegląd: Grok · 1 min 5 s.*shop/u);
    expect(container.querySelector(".decide")).toBeNull();
    expect(textOf("#tab-home b")).toBe("2");
    act(() => push({ ...STATE, tasks }));
    expect(container.querySelector(".agent-counts")?.textContent).toContain("Wywołani: 0");
  });

  it("lists sessions and whips only where allowed", () => {
    const [first, , second] = container.querySelectorAll<HTMLButtonElement>(".sessions button");
    expect(container.querySelector(".sessions")?.textContent).toContain("shop");
    expect(second?.disabled).toBe(true);
    act(() => first?.click());
    expect(api.whip).toHaveBeenCalledWith("claude-desktop:a");
  });

  it("names a session after its repository and shows the whole name and path in the tooltip", () => {
    const [session] = STATE.sessions;
    act(() => push({ ...STATE, sessions: [{ ...session!, cwd: "C:/runs/whipster-d17db358/worktree", project: "shop-panel" }] }));
    const name = container.querySelector(".sessions .who > strong");
    expect([name?.textContent, name?.getAttribute("title")]).toEqual(["shop-panel", "shop-panel\nC:/runs/whipster-d17db358/worktree"]);
  });

  it("connects and disconnects tools", () => {
    openTab("Ustawienia");
    act(() => button("Odłącz").click());
    expect(api.setConnected).toHaveBeenCalledWith("claude", false);
    act(() => button("Podłącz").click());
    expect(api.setConnected).toHaveBeenCalledWith("codex", true);
  });

  it("says which tools and routers are connected", () => {
    openTab("Ustawienia");
    const states = () => [...container.querySelectorAll(".connections small")].map(({ textContent }) => textContent);
    act(() => push({ ...STATE, connected: { ...STATE.connected, claude: true, codex: false, opencode: true }, routerConnected: { ...STATE.routerConnected, claude: true, codex: false } }));
    expect(states()[0]).toBe("✔ podłączony · ✔ router");
    expect(states()[1]).toBe("niepodłączony · router odłączony");
    expect(states().at(-1)).toBe("✔ podłączony");
  });

  it("leaves zero counts out of a session row", () => {
    const [first] = STATE.sessions;
    act(() => push({ ...STATE, sessions: [{ ...first!, tasks: [], whips: 0, quietMinutes: 0 }] }));
    expect(textOf(".sessions .facts")).toBe("");
  });

  it("turns Turbo on and off on the main page", () => {
    const toggle = () => container.querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(toggle().checked).toBe(false);
    act(() => toggle().click());
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ turbo: true, folders: ["C:/work"] }));
    act(() => push({ ...STATE, settings: { ...STATE.settings, turbo: true } }));
    expect(toggle().checked).toBe(true);
    act(() => toggle().click());
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ turbo: false }));
  });

  it("saves settings", () => {
    openTab("Ustawienia");
    const boxes = container.querySelectorAll<HTMLInputElement>(".settings input");
    act(() => boxes.forEach((box) => box.click()));
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ walking: false }));
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ desktop: true }));
    change("select", "manual", "change");
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ whipMode: "manual" }));
    change("label:nth-of-type(2) select", "5", "change");
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ maxWhips: 5 }));
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ sound: false }));
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ startAtLogin: false }));
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ askCommands: false }));
    change("label:nth-of-type(8) textarea", "C:/a\n\n C:/b ", "focusout");
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ folders: ["C:/a", "C:/b"] }));
    change("label:nth-of-type(9) textarea", "npm test", "focusout");
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ rules: ["npm test"] }));
    change("label:nth-of-type(10) textarea", "browser\nops", "focusout");
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ ownAgents: ["browser", "ops"] }));
  });

  it("shows the numbers of today, a silent agent and progress only where there are steps", () => {
    expect(textOf(".today .shift")).toContain("42strzały z bicza");
    const [first, second] = container.querySelectorAll(".sessions > li");
    expect(first?.textContent).toContain("cisza od minut: 14");
    expect(first?.textContent).toContain("zadania: 0/1");
    expect(first?.querySelector("progress")).not.toBeNull();
    expect(second?.textContent).not.toContain("0/0");
    expect(second?.querySelector("progress")).toBeNull();
  });

  it("walks in the bar, strikes for working sessions and stays there when carried", () => {
    const lane = { left: 0, top: 665, width: 800, height: 72 };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(lane as DOMRect);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const grab = vi.spyOn(Roamer.prototype, "grab");
    const drag = vi.spyOn(Roamer.prototype, "drag");
    const struck = new Set<string>();
    for (let frame = 0; frame < 400; frame += 1) {
      act(() => vi.advanceTimersByTime(16));
      container.querySelectorAll<HTMLElement>(".hit").forEach((card) => struck.add(card.dataset.session ?? ""));
    }
    expect([...struck]).toEqual(["codex:b"]);
    expect(api.whip).not.toHaveBeenCalled();
    act(() => push({ ...STATE, cracks: 2, whipped: "claude-desktop:a" }));
    for (let frame = 0; frame < 200 && container.querySelector(".real") === null; frame += 1) {
      act(() => vi.advanceTimersByTime(16));
    }
    expect(container.querySelector<HTMLElement>(".real")?.dataset.session).toBe("claude-desktop:a");
    const point = (type: string, x: number, y: number) =>
      act(() => {
        document.body.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true }));
      });
    const pressAt = (y: number) => {
      for (let x = 0; x < 800; x += 20) {
        point("pointerdown", x, y);
      }
    };
    pressAt(400);
    pressAt(750);
    expect(grab).not.toHaveBeenCalled();
    pressAt(715);
    expect(grab).toHaveBeenCalled();
    point("pointermove", 300, 200);
    expect(drag.mock.contexts.at(-1)).toMatchObject({ x: 600, y: HEAD_HEIGHT });
    point("pointerup", 300, 200);
    act(() => vi.advanceTimersByTime(300));
    expect(drag.mock.contexts.at(-1)).toMatchObject({ mode: "ground", y: 130 });
    vi.restoreAllMocks();
  });

  it("shows the window of a session and says when there is none", async () => {
    const show = container.querySelector<HTMLButtonElement>('[title^="Wysuwa"]');
    await act(async () => show?.click());
    expect(api.showSession).toHaveBeenCalledWith("claude-desktop:a");
    expect(show?.textContent).toBe("Pokaż okno");
    api.showSession.mockResolvedValueOnce(false);
    await act(async () => show?.click());
    expect(show?.textContent).toBe("Pokaż okno");
    expect(textOf('.lost[role="status"]')).toBe("Nie widzę jej okna");
    await act(async () => show?.click());
    expect(container.querySelector(".lost")).toBeNull();
  });

  it("connects the router", () => {
    openTab("Ustawienia");
    act(() => button("Podłącz router").click());
    expect(api.setRouterConnected).toHaveBeenCalledWith("claude", true);
    act(() => button("Odłącz router").click());
    expect(api.setRouterConnected).toHaveBeenLastCalledWith("codex", false);
  });

  const LINKED: AppState = { ...STATE, connected: { claude: true, codex: true, grok: true, opencode: true } };
  const saved = () => api.saveRouting.mock.lastCall?.[0] ?? parseRouting({});
  const apply = () => act(() => push({ ...LINKED, routing: saved() }));
  const click = (selector: string) => {
    act(() => container.querySelector<HTMLElement>(selector)?.click());
    apply();
  };

  describe("flow builder", () => {
    const press = (label: string) => {
      act(() => button(label).click());
      apply();
    };
    const flow = () => saved().flows[0];
    const pool = (index = 0) => flow()?.pools[index];
    const enter = (selector: string, value: string) => {
      const input = container.querySelector<HTMLInputElement>(selector);
      act(() => input?.focus());
      act(() => {
        if (input !== null) {
          input.value = value;
        }
        input?.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      });
      expect(document.activeElement).toBe(input);
      act(() => {
        input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      apply();
    };
    const blur = (selector: string, value: string) => {
      act(() => {
        const input = container.querySelector<HTMLInputElement>(selector);
        if (input !== null) {
          input.value = value;
          input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        }
      });
      apply();
    };
    const drag = (selector: string, type: string) =>
      act(() => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "dataTransfer", { value: { setData: () => {} } });
        container.querySelector(selector)?.dispatchEvent(event);
      });

    beforeEach(() => {
      act(() => push(LINKED));
      openTab("Router");
      press("+ Nowy przebieg");
    });

    it("drops agents into a pool and reorders them", () => {
      click('.pool [aria-label="Usuń: OpenCode"]');
      expect(pool()).toMatchObject({ name: "tests", providers: ["codex", "grok"], pick: "smart", ask: true });
      press("inteligentnie");
      press("najwięcej limitu");
      drag(".agents .opencode", "dragstart");
      drag(".pool", "dragover");
      expect(container.querySelector(".pool")?.className).toContain("over");
      drag(".pool", "drop");
      apply();
      expect(pool()?.providers).toEqual(["codex", "grok", "opencode"]);
      drag(".pool .opencode", "dragstart");
      drag(".pool .codex", "dragover");
      drag(".pool .codex", "drop");
      apply();
      expect(pool()?.providers).toEqual(["opencode", "codex", "grok"]);
      drag(".pool .codex", "dragstart");
      drag(".pool .codex", "drop");
      drag(".pool .codex", "dragstart");
      drag(".pool .codex", "dragend");
      drag(".pool", "drop");
      drag(".pool", "dragleave");
      apply();
      expect(pool()?.providers).toEqual(["opencode", "codex", "grok"]);
      click('[aria-label="Wcześniej: Grok"]');
      expect(pool()?.providers).toEqual(["opencode", "grok", "codex"]);
      click('.pool [aria-label="Usuń: OpenCode"]');
      expect(pool()?.providers).toEqual(["grok", "codex"]);
      change('[aria-label="Dodaj agenta…"]', "claude-cli", "change");
      apply();
      expect(pool()?.providers.at(-1)).toBe("claude-cli");
    });

    it("offers only connected tools", () => {
      act(() => push({ ...STATE, routing: saved() }));
      expect([...container.querySelectorAll(".agents .provider")].map(({ textContent }) => textContent)).toEqual([
        "Claude CLI",
        "Claude (IDE, SDK)",
      ]);
      expect(container.querySelector(".pool .codex")?.textContent).toContain("niepodłączony");
      expect(container.querySelector('[aria-label="Dodaj agenta…"]')?.textContent).not.toContain("Grok");
      act(() => button("+ Podłącz kolejne").click());
      expect(container.querySelector('[aria-selected="true"]')?.id).toBe("tab-settings");
    });

    it("saves the names of a flow and a pool with Enter", () => {
      enter('[aria-label="Nazwa przebiegu"]', "Sklep");
      expect(flow()?.name).toBe("Sklep");
      enter(".pool header input", "Menu");
      expect(pool()?.name).toBe("Menu");
    });

    it("asks before it removes a flow or a pool", () => {
      const calls = api.saveRouting.mock.calls.length;
      act(() => button("Usuń przebieg").click());
      expect(textOf(".toolbar .confirm")).toContain("Usunąć „Przebieg 1”?");
      expect(document.activeElement?.textContent).toBe("Anuluj");
      act(() => button("Anuluj").click());
      expect(container.querySelector(".confirm")).toBeNull();
      expect(document.activeElement?.textContent).toBe("Usuń przebieg");
      act(() => container.querySelector<HTMLElement>('[aria-label="Usuń: testy"]')?.click());
      expect(textOf(".pool .confirm")).toContain("Usunąć „testy”?");
      expect(api.saveRouting).toHaveBeenCalledTimes(calls);
      press("Usuń");
      expect(flow()?.pools).toEqual([]);
      act(() => button("Usuń przebieg").click());
      press("Usuń");
      expect(saved().flows).toEqual([]);
      expect(textOf(".router .empty")).toContain("Nie masz jeszcze przebiegu");
    });

    it("forgets the questions and half-typed names of a run when another one with the same pool ids opens", () => {
      const [first] = saved().flows;
      const routing = { ...saved(), flows: [first!, { ...first!, id: "other", name: "Drugi" }] };
      act(() => push({ ...LINKED, routing }));
      const calls = api.saveRouting.mock.calls.length;
      act(() => button("Usuń przebieg").click());
      act(() => container.querySelector<HTMLElement>('[aria-label="Usuń: testy"]')?.click());
      write('[aria-label="Nazwa przebiegu"]', "Skl");
      write(".pool header input", "Men");
      expect(container.querySelectorAll(".confirm")).toHaveLength(2);
      act(() => button("Drugi").click());
      expect(container.querySelector(".confirm")).toBeNull();
      expect(container.querySelector<HTMLInputElement>('[aria-label="Nazwa przebiegu"]')?.value).toBe("Drugi");
      expect(container.querySelector<HTMLInputElement>(".pool header input")?.value).toBe("testy");
      expect(api.saveRouting).toHaveBeenCalledTimes(calls);
    });

    it("lets the user allow agents of a background pool to pass work on", () => {
      const box = () => [...container.querySelectorAll("label")].find((label) => label.textContent === "Agenci mogą przekazywać pracę dalej")?.querySelector("input");
      expect(box()?.checked).toBe(false);
      expect(container.querySelector(".pool")?.textContent).toContain("16");
      act(() => box()?.click());
      apply();
      expect(pool()).toMatchObject({ delegate: true });
      press("w tle");
      expect(box()).toBeUndefined();
    });

    it("adds, names and removes pools of any kind", () => {
      press("+ Własny zbiornik");
      press("+ Własny zbiornik");
      expect(flow()?.pools.map(({ name }) => name)).toEqual(["tests", "Własny zbiornik", "Własny zbiornik 2"]);
      blur(".pool:nth-of-type(2) header input", "Duże refaktory");
      blur(".pool:nth-of-type(3) header input", "testy");
      expect(flow()?.pools.map(({ name }) => name)).toEqual(["tests", "Duże refaktory", "Własny zbiornik 2"]);
      click('[aria-label="Usuń: Duże refaktory"]');
      press("Usuń");
      press("+ opisy");
      expect(flow()?.pools.map(({ name }) => name)).toEqual(["tests", "Własny zbiornik 2", "docs"]);
      expect(container.textContent).toContain("Wrzuć tu agenta");
    });

    it("sets how a pool picks, asks and shares, and who hands out work", () => {
      press("pyta o zgodę");
      click(".pool .inline input");
      press("inteligentnie");
      change(".pool .inline select", "user", "change");
      apply();
      expect(pool()).toMatchObject({ pick: "limit", ask: false, shared: true, decider: "user" });
      press("najwięcej limitu");
      press("moja kolejność");
      change(".agents select", "codex", "change");
      apply();
      expect(flow()?.main).toBe("codex");
      press("Włącz");
      expect(saved().active).toBe(flow()?.id);
      press("Włączony");
      expect(saved().active).toBeNull();
      blur('[aria-label="Nazwa przebiegu"]', "Sklep");
      expect(flow()?.name).toBe("Sklep");
    });

    it("sets a model and effort per agent and difficulty in a background pool", () => {
      blur('[aria-label="model: Codex, trudne"]', "gpt-big");
      expect(pool()?.models).toEqual({ codex: { hard: { model: "gpt-big", effort: null } } });
      change('[aria-label="Wysiłek: Codex, trudne"]', "xhigh", "change");
      apply();
      change('[aria-label="Wysiłek: Grok, lekkie"]', "low", "change");
      apply();
      expect(pool()?.models).toEqual({ codex: { hard: { model: "gpt-big", effort: "xhigh" } }, grok: { light: { model: "", effort: "low" } } });
      blur('[aria-label="model: Codex, trudne"]', "bad model;");
      change('[aria-label="Wysiłek: Codex, trudne"]', "", "change");
      apply();
      expect(pool()?.models).toEqual({ grok: { light: { model: "", effort: "low" } } });
      press("w tle");
      expect(container.querySelector(".models")).toBeNull();
    });

    it("takes typed limits, a reserve and pauses", async () => {
      openTab("Zużycie i wyniki");
      blur('[aria-label="Ile % zostało: Grok"]', "30");
      expect(saved().typed.grok?.remaining).toBe(30);
      const codex = {
        remaining: 4,
        at: Date.now(),
        windows: [
          { label: "session", remaining: 100, resetsAt: null },
          { label: "week", remaining: 4, resetsAt: Date.now() + 26 * 3_600_000 },
          { label: "Fable", remaining: 50, resetsAt: Date.now() + 90 * 60_000 },
        ],
      };
      act(() => push({ ...LINKED, routing: saved(), readings: { codex }, limits: currentLimits({ codex }, saved().typed, Date.now()) }));
      expect(container.querySelector(".limits")?.textContent).toContain("tydzieńzostało 4%↻ 1 d 2 h");
      expect(container.querySelectorAll(".window.low")).toHaveLength(1);
      openTab("Router");
      expect(container.querySelector(".pool .codex")?.className).toContain("off");
      openTab("Zużycie i wyniki");
      blur('[aria-label="Ile % zostało: Grok"]', "");
      expect(saved().typed).toEqual({});
      blur(".limits > .inline input", "20");
      blur(".limits > .inline input", "200");
      expect(saved().reserve).toBe(20);
      press("Wstrzymaj");
      expect(saved().paused).toEqual(["claude"]);
      press("Wstrzymany");
      expect(saved().paused).toEqual([]);
      await act(async () => button("Odśwież").click());
      expect(api.refreshLimits).toHaveBeenCalledTimes(1);
    });

    it("shows how old a reading is and says when the router no longer trusts it", () => {
      openTab("Zużycie i wyniki");
      const at = Date.now();
      const readings = { codex: { remaining: 60, at, windows: [{ label: "week", remaining: 60, resetsAt: at + 50 * 3_600_000 }] } };
      const show = () => act(() => push({ ...LINKED, readings, limits: currentLimits(readings, {}, Date.now()) }));
      const age = () => textOf(".limits .age");
      const field = () => container.querySelector('[aria-label^="Ile % zostało: Codex"]');
      const pass = (ms: number) => {
        vi.setSystemTime(Date.now() + ms - 60_000);
        act(() => vi.advanceTimersByTime(60_000));
      };
      show();
      expect(age()).toBe("Odczyt sprzed: 0 h 0 min");
      pass(12 * 60_000);
      expect(age()).toBe("Odczyt sprzed: 0 h 12 min");
      expect(field()).toBeNull();
      pass(READING_FOR_MS);
      show();
      expect(age()).toBe("Odczyt sprzed: 0 h 32 min. Jest za stary, więc router go nie używa.");
      expect(textOf(".limits .window")).toContain("zostało 60%");
      expect(field()).not.toBeNull();
      speak("en");
      expect(age()).toBe("Read 0 h 32 min ago. That is too old, so the router does not use it.");
    });

    it("saves a weekly reserve per subscription, forgets a cleared one and ignores one above 100", () => {
      openTab("Zużycie i wyniki");
      blur('[aria-label="Rezerwa tygodniowa (%): Claude Code"]', "15");
      blur('[aria-label="Rezerwa tygodniowa (%): Grok"]', "0");
      expect(saved().weekReserve).toEqual({ claude: 15, grok: 0 });
      blur('[aria-label="Rezerwa tygodniowa (%): Claude Code"]', "200");
      expect(container.querySelector<HTMLInputElement>('[aria-label="Rezerwa tygodniowa (%): Claude Code"]')?.value).toBe("15");
      expect(saved().weekReserve).toEqual({ claude: 15, grok: 0 });
      blur('[aria-label="Rezerwa tygodniowa (%): Claude Code"]', "");
      expect(saved().weekReserve).toEqual({ grok: 0 });
    });

    it("offers a weekly reserve for every subscription but OpenCode", () => {
      openTab("Zużycie i wyniki");
      expect(container.querySelectorAll(".limits li")).toHaveLength(4);
      expect(container.querySelectorAll('[aria-label^="Rezerwa tygodniowa (%): "]')).toHaveLength(3);
      expect(container.querySelector('[aria-label="Rezerwa tygodniowa (%): OpenCode"]')).toBeNull();
    });

    it("saves the hours before a reset, turns them off when cleared and ignores a negative number", () => {
      const hours = '[aria-label="Najpierw zużyj limit, który odnowi się w ciągu (h), 0 = wyłączone"]';
      openTab("Zużycie i wyniki");
      blur(hours, "12");
      expect(saved().expiringHours).toBe(12);
      blur(hours, "-1");
      expect(container.querySelector<HTMLInputElement>(hours)?.value).toBe("12");
      expect(saved().expiringHours).toBe(12);
      blur(hours, "");
      expect(saved().expiringHours).toBe(0);
    });

    it("keeps the saved numbers when a field holds an unfinished one", () => {
      const reserve = '[aria-label="Rezerwa tygodniowa (%): Claude Code"]';
      const hours = '[aria-label="Najpierw zużyj limit, który odnowi się w ciągu (h), 0 = wyłączone"]';
      openTab("Zużycie i wyniki");
      blur(reserve, "15");
      blur(hours, "12");
      for (const selector of [reserve, hours]) {
        Object.defineProperty(container.querySelector(selector), "validity", { value: { badInput: true } });
        blur(selector, "");
      }
      expect(saved()).toMatchObject({ weekReserve: { claude: 15 }, expiringHours: 12 });
    });

    describe("the order the router uses", () => {
      const shown = () => [...container.querySelectorAll(".pool .provider > span")].map(({ firstChild }) => firstChild?.textContent);
      const week = (remaining: number, resetsAt: number | null = null) => ({ remaining, at: Date.now(), windows: [{ label: "week", remaining, resetsAt }] });
      const show = (extra: object, readings: Parameters<typeof currentLimits>[0]) =>
        act(() => push({ ...LINKED, routing: { ...saved(), ...extra }, limits: currentLimits(readings, {}, Date.now()) }));

      it("shows a reserved agent last and moves the right agent with the arrow", () => {
        const showReserved = () => show({ weekReserve: { codex: 20 } }, { codex: week(20) });
        const lift = (name: string) => act(() => container.querySelector<HTMLElement>(`[aria-label="Wcześniej: ${name}"]`)?.click());
        press("inteligentnie");
        press("najwięcej limitu");
        expect(pool()?.providers).toEqual(["codex", "grok", "opencode"]);
        showReserved();
        expect(shown()).toEqual(["Grok", "OpenCode", "Codex"]);
        expect(container.querySelector('[aria-label="Wcześniej: Codex"]')).toBeNull();
        lift("OpenCode");
        expect(pool()?.providers).toEqual(["codex", "opencode", "grok"]);
        showReserved();
        lift("OpenCode");
        expect(pool()?.providers).toEqual(["opencode", "codex", "grok"]);
        showReserved();
        expect(shown()).toEqual(["OpenCode", "Grok", "Codex"]);
        lift("Codex");
        expect(pool()?.providers).toEqual(["codex", "opencode", "grok"]);
      });

      it("shows an agent first once its limit resets within the hours", () => {
        show({ expiringHours: 1 }, { codex: week(90), grok: week(40, Date.now() + 90 * 60_000) });
        expect(shown()[0]).toBe("Codex");
        vi.setSystemTime(Date.now() + 30 * 60_000);
        act(() => vi.advanceTimersByTime(60_000));
        expect(shown()[0]).toBe("Grok");
      });
    });

    it("shows usage by day, tool and model", async () => {
      const row = { input: 100, output: 100, cacheRead: 800, cacheWrite: 0, cacheLong: 0, requests: 3 };
      const noon = new Date().setHours(12, 0, 0, 0);
      const day = dayOf(noon);
      api.getUsage.mockResolvedValueOnce({
        at: 1,
        rows: [
          { ...row, day, client: "claude", model: "claude-x", cost: 2 },
          { ...row, day, client: "codex", model: "gpt-y", cost: null },
          { ...row, day: dayOf(noon - 10 * 86_400_000), client: "claude", model: "claude-old", cost: 40 },
          { ...row, day: dayOf(noon - 80 * 86_400_000), client: "claude", model: "claude-ancient", cost: 1 },
        ],
      });
      await act(async () => button("Zużycie i wyniki").click());
      const spent = () => container.querySelector(".spent")?.textContent ?? "";
      expect(spent()).toContain("claude-x");
      expect(spent()).not.toContain("claude-old");
      expect(container.querySelectorAll(".chart li")).toHaveLength(7);
      act(() => button("30 dni").click());
      expect(spent()).toContain("claude-old");
      expect(spent()).not.toContain("claude-ancient");
      act(() => button("całość").click());
      expect(spent()).toContain("claude-ancient");
      expect(container.querySelectorAll(".chart li")).toHaveLength(81);
      act(() => button("30 dni").click());
      act(() => container.querySelectorAll<HTMLButtonElement>(".spent dl button")[1]?.click());
      expect(container.querySelector(".chart li:last-child")?.getAttribute("aria-label")).toMatch(/2\s?(tys|000)/u);
      act(() => container.querySelectorAll<HTMLButtonElement>(".spent dl button")[0]?.click());
      act(() => [...container.querySelectorAll<HTMLButtonElement>(".spent header button")].at(-1)?.click());
      expect(spent()).not.toContain("claude-x");
      expect(spent()).toContain("—");
    });
  });

  it("offers another try when usage cannot be counted and keeps the last numbers", async () => {
    act(() => push({ ...STATE, settings: { ...STATE.settings, desktop: true } }));
    api.getUsage.mockRejectedValueOnce(new Error("no logs"));
    await act(async () => button("Zużycie i wyniki").click());
    expect(textOf('.spent [role="alert"]')).toContain("Nie udało się policzyć zużycia.");
    expect(textOf(".spent")).not.toContain("Liczę zużycie");
    await act(async () => button("Spróbuj ponownie").click());
    expect(api.getUsage).toHaveBeenCalledTimes(2);
    expect(container.querySelector(".spent .problem")).toBeNull();
    expect(container.querySelector(".chart")).not.toBeNull();
    api.getUsage.mockRejectedValueOnce(new Error("no logs"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });
    expect(container.querySelector(".spent .problem")).not.toBeNull();
    expect(container.querySelector(".chart")).not.toBeNull();
  });

  describe("slow usage reports", () => {
    type Report = Awaited<ReturnType<WhipsterApi["getUsage"]>>;
    const hold = () => {
      const pending = Promise.withResolvers<Report>();
      api.getUsage.mockReturnValueOnce(pending.promise);
      return pending;
    };
    const report = (model: string): Report => ({
      at: 1,
      rows: [{ day: dayOf(Date.now()), client: "claude", model, cost: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheLong: 0, requests: 1 }],
    });
    const wait = () => act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    const open = () => act(async () => button("Zużycie i wyniki").click());

    beforeEach(() => act(() => push({ ...STATE, settings: { ...STATE.settings, desktop: true } })));

    it("does not ask again while a request still runs", async () => {
      const first = hold();
      await open();
      await wait();
      await wait();
      expect(api.getUsage).toHaveBeenCalledTimes(1);
      await act(async () => first.resolve(report("model-first")));
      expect(textOf(".spent")).toContain("model-first");
      await wait();
      expect(api.getUsage).toHaveBeenCalledTimes(2);
    });

    it.each(["answer", "error"])("ignores a late %s once the user has asked again", async (kind) => {
      api.getUsage.mockRejectedValueOnce(new Error("no logs"));
      await open();
      const late = hold();
      await wait();
      const newest = hold();
      await act(async () => button("Spróbuj ponownie").click());
      expect(api.getUsage).toHaveBeenCalledTimes(3);
      await act(async () => newest.resolve(report("model-new")));
      await act(async () => (kind === "answer" ? late.resolve(report("model-late")) : late.reject(new Error("no logs"))));
      expect(textOf(".spent")).toContain("model-new");
      expect(textOf(".spent")).not.toContain("model-late");
      expect(container.querySelector(".spent .problem")).toBeNull();
    });
  });

  describe("tasks on the dashboard", () => {
    it("shows every change to decide and keeps a typed note when newer ones come or the order changes", () => {
      const change = { fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "done", decision: "wait" };
      const changes = (count: number) => Array.from({ length: count }, (_, index) => ({ ...change, id: String(index + 1), endedAt: index + 1 }));
      const show = (tasks: readonly object[]) => act(() => push({ ...STATE, tasks: parseTasks(tasks) }));
      const list = ".home > .waiting > .tasks > li";
      const note = (item: string) => container.querySelector<HTMLInputElement>(`${list}:${item} .decide input`)?.value;
      show(changes(10));
      write(`${list}:last-child .decide input`, "Dodaj ceny");
      show(changes(12));
      expect(container.querySelectorAll(list)).toHaveLength(12);
      expect(container.querySelector(".home > .waiting .more")).toBeNull();
      expect(note("last-child")).toBe("Dodaj ceny");
      show([...changes(12).slice(1), { ...change, id: "1", endedAt: 99, result: "Report" }]);
      expect(note("first-child")).toBe("Dodaj ceny");
      expect(note("last-child")).toBe("");
    });

    it("puts approvals and changes to decide together and counts both on the tab", () => {
      const change = { fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "done", decision: "wait" };
      const tasks = parseTasks([{ ...change, id: "1" }, { ...change, id: "2", parentId: "1", rootId: "1" }, { ...change, id: "3", decision: "accept" }]);
      act(() => push({ ...STATE, tasks }));
      expect(textOf("#tab-home b")).toBe("4");
      expect(textOf('tolemak-field[label="Czeka na Ciebie"]')).toBe("4");
      expect([...(container.querySelector(".home > .waiting")?.children ?? [])].map(({ className }) => className)).toEqual(["", "approval", "approval", "tasks"]);
      expect(container.querySelectorAll(".home > .waiting .decide")).toHaveLength(2);
      act(() => push({ ...STATE, approvals: [], tasks: parseTasks([{ ...change, id: "1" }]) }));
      expect(textOf("#tab-home b")).toBe("1");
      act(() => push({ ...STATE, approvals: [] }));
      expect(container.querySelector("#tab-home b")).toBeNull();
      expect(textOf(".home > .waiting")).toContain("Nic nie czeka.");
    });

    it("lets the user read the whole text of a task", () => {
      const text = `First line\n${"long ".repeat(200)}end`;
      act(() => push({ ...STATE, tasks: parseTasks([{ id: "1", fromSource: "codex", toSource: "grok", background: true, state: "working", text }]) }));
      const order = container.querySelector<HTMLDetailsElement>(".at-work .order");
      expect(order?.open).toBe(false);
      act(() => order?.querySelector("summary")?.click());
      expect(order?.open).toBe(true);
      expect(order?.querySelector("pre")?.textContent).toBe(text);
    });

    it("lists a task under its title and keeps the full text out of the closed row", () => {
      const task = { id: "1", fromSource: "codex", toSource: "grok", background: true, state: "working", cwd: "/tmp/worktree", brief: "Goal: a cart. Secret plan.", text: "Goal: a cart. Secret plan." };
      const show = (extra: object) => act(() => push({ ...STATE, tasks: parseTasks([{ ...task, ...extra }]).map((item) => Object.assign({}, item, { project: "shop" })) }));
      const row = ".at-work > .tasks > li";
      show({ title: "Cart prices" });
      expect(textOf(`${row} > strong`)).toBe("Cart prices");
      show({});
      expect(textOf(`${row} > strong`)).toBe("a cart.");
      expect(textOf(`${row} > span`)).toContain("· shop");
      expect(container.querySelector(`${row} > span`)?.getAttribute("title")).toBe("/tmp/worktree");
      expect(textOf(`${row} summary`)).toBe("Pełna treść zadania");
      expect([...container.querySelectorAll(`${row} > :not(details)`)].map(({ textContent }) => textContent).join()).not.toContain("Secret plan");
      speak("en");
      expect(textOf(`${row} summary`)).toBe("Full task text");
    });

    describe("saved for later", () => {
      const DAY_MS = 86_400_000;
      const list = () => folded("Odłożone na później");
      const show = (...tasks: { readonly hold: Hold | null; readonly days?: number }[]) =>
        act(() => push({
          ...STATE,
          backlog: tasks.flatMap(({ hold, days = 2 }, index) =>
            parseTasks([{ id: String(index + 1), fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "queued", cwd: "/work/shop", title: "Cart", text: "Tidy the cart", savedAt: Date.now() - days * DAY_MS }])
              .map((task) => Object.assign(task, { hold }))),
        }));
      const press = (label: string) => act(() => [...(list()?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === label)?.click());

      it("lists tasks with folder, age, mark of an old one and the reason, in both languages", () => {
        const at = Date.now() + DAY_MS;
        show({ hold: { kind: "early", at } }, { hold: { kind: "low" }, days: 61 }, { hold: null });
        expect(list()?.querySelector("summary")?.textContent).toBe("Odłożone na później: 3");
        const rows = () => [...(folded("Odłożone na później") ?? folded("Saved for later"))?.querySelectorAll(".tasks > li") ?? []].map(({ textContent }) => textContent);
        expect(rows()[0]).toContain("Odłożone 2 dni temuCartshop · testyRuszy najwcześniej");
        expect(rows()[1]).toContain("starsze niż 60 dniZ limitu tygodniowego zostało mniej niż 30%");
        expect(rows()[0]).not.toContain("starsze");
        expect(rows()[2]).toContain("Whipster sprawdza najpierw limity.");
        expect(list()?.querySelector("li > span")?.getAttribute("title")).toBe("/work/shop");
        speak("en");
        expect(rows()[0]).toContain(`Saved 2 days agoCartshop · testsStarts ${new Date(at).toLocaleString("en")} at the earliest`);
        expect(rows()[1]).toContain("Saved 61 days agoCartshop · tests · older than 60 days");
      });

      it("starts a task, but not one that nobody could take", () => {
        show({ hold: { kind: "off" } });
        press("Uruchom teraz");
        expect(api.startSaved.mock.calls).toEqual([["1", undefined]]);
        show({ hold: { kind: "folder" } });
        expect(list()?.textContent).toContain("Nie ma już folderu tego zadania.");
        expect(list()?.querySelector<HTMLButtonElement>(".actions button")?.disabled).toBe(true);
      });

      it("shows the whole request before the button counts as consent, and names that request", () => {
        const request = { title: "→ codex (tests)", detail: "Tidy the cart\n\n$ sudo make\nFolder: /work/shop", role: { name: "tester", text: "Be strict" } };
        show({ hold: { kind: "off" } });
        show({ hold: { kind: "consent", request } });
        const asked = () => container.querySelector(".tasks .request");
        expect(asked()?.querySelector("strong")?.textContent).toBe(request.title);
        expect([...(asked()?.querySelectorAll("pre") ?? [])].map(({ textContent }) => textContent)).toEqual([request.detail, "Be strict"]);
        press("Zgódź się i uruchom");
        expect(api.startSaved).not.toHaveBeenCalled();
        act(() => vi.advanceTimersByTime(600));
        press("Zgódź się i uruchom");
        expect(api.startSaved.mock.calls).toEqual([["1", request]]);
        speak("en");
        expect(container.querySelector(".tasks .actions button")?.textContent).toBe("Approve and start");
      });

      it("removes a task only after a confirmation", () => {
        show({ hold: { kind: "busy" }, days: 0.1 });
        press("Usuń");
        expect(list()?.querySelector(".confirm strong")?.textContent).toBe("Usunąć to odłożone zadanie?");
        expect(api.removeSaved).not.toHaveBeenCalled();
        act(() => list()?.querySelector<HTMLButtonElement>(".confirm button")?.click());
        expect(api.removeSaved.mock.calls).toEqual([["1"]]);
      });
    });

    describe("changes the lead decides about", () => {
      const pools = [{ id: "led", name: "led", providers: ["codex"], decider: "lead", background: true }, { id: "mine", name: "mine", providers: ["codex"], decider: "user", background: true }];
      const routing = parseRouting({ active: "f", flows: [{ id: "f", name: "Team", main: "claude-desktop", pools }] });
      const change = { fromSource: "claude-desktop", toSource: "codex", background: true, state: "done", decision: "wait", flow: "f", pool: "led" };
      const list = () => folded("Nierozstrzygnięte zmiany agentów");
      const press = (label: string) => act(async () => [...(list()?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === label)?.click());

      beforeEach(() => act(() => push({ ...STATE, approvals: [], routing, tasks: parseTasks([{ ...change, id: "1", endedAt: 1 }, { ...change, id: "2", endedAt: 2 }, { ...change, id: "3", pool: "mine" }]) })));

      it("stay in a closed list and count neither on the tab nor in the bar", () => {
        expect(list()?.hasAttribute("open")).toBe(false);
        expect(list()?.querySelector("summary")?.textContent).toBe("Nierozstrzygnięte zmiany agentów: 2");
        expect(container.querySelectorAll(".home > .waiting .decide")).toHaveLength(1);
        expect(textOf("#tab-home b")).toBe("1");
        expect(textOf('tolemak-field[label="Czeka na Ciebie"]')).toBe("1");
        speak("en");
        expect(folded("Undecided changes of agents")?.querySelectorAll(".decide")).toHaveLength(2);
      });

      it("can be accepted, rejected or sent back one by one", async () => {
        await press("Przyjmij");
        write(".folded .decide input", "Dodaj ceny");
        await press("Odeślij");
        await press("Odrzuć");
        expect(api.decideChange.mock.calls).toEqual([["2", "accept"], ["2", "redo", "Dodaj ceny"], ["2", "reject"]]);
      });

      it("are all rejected only after a confirmation, also when one of them fails", async () => {
        const confirm = () => list()?.querySelectorAll<HTMLButtonElement>(".confirm button") ?? [];
        await press("Odrzuć wszystkie");
        expect(list()?.querySelector(".confirm strong")?.textContent).toContain("(2)");
        await act(async () => confirm()[1]?.click());
        expect(list()?.querySelector(".confirm")).toBeNull();
        expect(api.decideChange).not.toHaveBeenCalled();
        api.decideChange.mockRejectedValueOnce(new Error("busy"));
        await press("Odrzuć wszystkie");
        await act(async () => confirm()[0]?.click());
        expect(api.decideChange.mock.calls).toEqual([["2", "reject", "", { round: 0, forUser: false }], ["1", "reject", "", { round: 0, forUser: false }]]);
      });

      it("are rejected as they were when the question opened", async () => {
        await press("Odrzuć wszystkie");
        const later = [{ ...change, id: "1", endedAt: 1 }, { ...change, id: "2", endedAt: 5, rounds: 1 }, { ...change, id: "4", endedAt: 4 }];
        act(() => push({ ...STATE, approvals: [], routing, tasks: parseTasks(later) }));
        expect(list()?.querySelector("summary")?.textContent).toBe("Nierozstrzygnięte zmiany agentów: 3");
        expect(list()?.querySelector(".confirm strong")?.textContent).toContain("(2)");
        await act(async () => list()?.querySelector<HTMLButtonElement>(".confirm button")?.click());
        expect(api.decideChange.mock.calls).toEqual([["2", "reject", "", { round: 0, forUser: false }], ["1", "reject", "", { round: 0, forUser: false }]]);
      });
    });

    it("keeps a running root in the short list and hides its finished parts", () => {
      const base = { fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "working" };
      const parts = Array.from({ length: 9 }, (_, index) => ({ ...base, id: String(index + 2), parentId: "1", rootId: "1", state: index < 8 ? "done" : "working" }));
      const others = Array.from({ length: 8 }, (_, index) => ({ ...base, id: String(index + 20), state: "done" }));
      act(() => push({ ...STATE, tasks: parseTasks([{ ...base, id: "1" }, ...parts, ...others]) }));
      expect(container.querySelectorAll(".at-work > .tasks > li")).toHaveLength(1);
      expect(container.querySelectorAll(".at-work > .tasks > li > .parts > li")).toHaveLength(1);
      expect(container.querySelectorAll(".at-work > .tasks li button")).toHaveLength(2);
      expect(container.querySelector(".at-work > .tasks > li > .ended > summary")?.textContent).toBe("Zakończone i nieaktywne części: 8");
      expect(container.querySelectorAll(".at-work > .tasks > li > .ended .parts > li")).toHaveLength(8);
      expect(container.querySelector(".folded > .ended > summary")?.textContent).toBe("Zakończone i nieaktywne zadania: 8");
    });

    it("opens the report of a task older than the short list once more tasks are shown", () => {
      const base = { fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "done" };
      const tasks = parseTasks(Array.from({ length: 11 }, (_, index) => ({ ...base, id: String(index + 1), result: `Report ${index + 1}.` })));
      act(() => push({ ...STATE, tasks }));
      expect(container.querySelector(".at-work .tasks")).toBeNull();
      const past = container.querySelector(".folded > .ended");
      expect(past?.hasAttribute("open")).toBe(false);
      act(() => past?.querySelector("summary")?.click());
      expect(past?.hasAttribute("open")).toBe(true);
      expect(past?.textContent).not.toContain("Report 1.");
      act(() => button("Pokaż więcej").click());
      const oldest = container.querySelector(".folded > .ended > ul > li:last-child details");
      act(() => oldest?.querySelector("summary")?.click());
      expect([oldest?.hasAttribute("open"), oldest?.querySelector("pre")?.textContent]).toEqual([true, "Report 1."]);
      expect(past?.textContent).not.toContain("Pokaż więcej");
    });

    it.each([
      [0, 0, null],
      [10, 10, null],
      [11, 10, "Pokazano 10 z 11"],
      [200, 10, "Pokazano 10 z 200"],
    ])("shows at most ten of %i running tasks", (count, shown, note) => {
      const base = { fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "working" };
      act(() => push({ ...STATE, tasks: parseTasks(Array.from({ length: count }, (_, index) => ({ ...base, id: String(index + 1) }))) }));
      expect(container.querySelectorAll(".at-work > .tasks > li")).toHaveLength(shown);
      expect(container.querySelector(".at-work > .more output")?.textContent ?? null).toBe(note);
      expect(container.querySelector(".folded > .ended")).toBeNull();
    });

    it("shows the prepare command on the task in both languages, and nothing without one", () => {
      const task = { id: "1", fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "working", check: "npm test" };
      act(() => push({ ...STATE, tasks: parseTasks([{ ...task, prepare: "npm ci" }]) }));
      expect(textOf(".tasks li > small")).toBe("Komenda przygotowująca: npm ci");
      speak("en");
      expect(textOf(".tasks li > small")).toBe("Prepare command: npm ci");
      act(() => push({ ...STATE, tasks: parseTasks([task]) }));
      expect(container.querySelector(".tasks li > small")).toBeNull();
    });

    it("shows the failed step, the exit code and the end of the output in both languages", () => {
      const base = { id: "1", fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "failed", failure: "check" };
      const show = (checkFailure: object) => act(() => push({ ...STATE, tasks: parseTasks([{ ...base, checkFailure }]) }));
      const shown = () => container.querySelector(".check-failure")?.textContent ?? "";
      show({ step: "npm ci", code: 1, output: "ENOTFOUND registry" });
      expect(shown()).toBe("Nieudany krok: npm ci · kod wyjścia 1ENOTFOUND registry");
      show({ step: "npm test", signal: "SIGKILL" });
      expect(shown()).toContain("przerwany sygnałem SIGKILL(brak wyjścia)");
      show({ timedOut: true });
      expect(shown()).toContain("nieznany · przekroczony czas");
      show({ byCommand: true, code: 2, output: "log" });
      expect(shown()).toContain("Twoje polecenie nie podało kroku; jego własny wynik · kod wyjścia 2");
      speak("en");
      show({ step: "npm test", code: 1 });
      expect(shown()).toBe("Failed step: npm test · exit code 1(no output)");
      show({ step: "npm test", signal: "SIGTERM" });
      expect(shown()).toContain("ended by signal SIGTERM");
      show({ step: "npm test", timedOut: true });
      expect(shown()).toContain("ran out of time");
      show({ step: "npm test", output: "x" });
      expect(shown()).toContain("did not start");
    });

    it.each([
      ["user", "zatrzymane przez Ciebie · zmiana czeka na decyzję", "stopped by you · change waits for a decision"],
      ["closed", "zmiana czeka na decyzję", "change waits for a decision"],
      ["timeout", "zmiana czeka na decyzję", "change waits for a decision"],
    ])("shows that a task ended by %s has a change to decide", (failure, polish, english) => {
      const task = { id: "1", fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "failed", decision: "wait", place: "C:/copy", failure };
      act(() => push({ ...STATE, tasks: parseTasks([task]) }));
      const shown = () => container.querySelector(".tasks")?.textContent ?? "";
      expect(shown()).toContain(polish);
      expect(["Przyjmij", "Odrzuć", "Odeślij"].map((label) => button(label).disabled)).toEqual([true, false, true]);
      write(".decide input", "Dodaj ceny");
      expect(button("Odeślij").disabled).toBe(false);
      speak("en");
      expect(shown()).toContain(english);
      expect(shown()).toContain("The check has not passed, so you cannot accept the change. Send it back with notes or reject it.");
    });

    it("tells a check that could not run from a failed one and accepts either only with a reason", () => {
      const base = { id: "1", fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "failed", decision: "wait", place: "C:/copy" };
      const show = (extra: object) => act(() => push({ ...STATE, tasks: parseTasks([{ ...base, ...extra }]) }));
      const shown = () => container.querySelector(".tasks")?.textContent ?? "";
      show({ failure: "check-not-run" });
      expect(shown()).toContain("sprawdzenie nie ruszyło · zmiana czeka na decyzję");
      expect(shown()).toContain("Sprawdzenie nie mogło ruszyć");
      expect(shown()).not.toContain("nieudane sprawdzenie");
      expect(button("Przyjmij mimo to").disabled).toBe(true);
      write(".decide input", "Brak Javy, CI przeszło");
      act(() => button("Przyjmij mimo to").click());
      expect(api.decideChange).toHaveBeenLastCalledWith("1", "accept", "Brak Javy, CI przeszło");
      show({ failure: "check" });
      expect(shown()).toContain("nieudane sprawdzenie");
      expect(shown()).toContain("Sprawdzenie nie przeszło");
      show({ failure: "check-timeout" });
      expect(shown()).toContain("sprawdzenie trwało za długo · zmiana czeka na decyzję");
      expect(shown()).toContain("Sprawdzenie trwało za długo, więc nie dało wyniku.");
      expect(shown()).toContain("Przyjmij mimo to");
      show({ state: "done", isStale: true });
      expect(shown()).toContain("Pliki zmieniły się po udanym sprawdzeniu");
      expect(shown()).toContain("Przyjmij mimo to");
      show({ failure: "restart" });
      expect(button("Przyjmij").disabled).toBe(true);
      show({ failure: "check", decision: "accept", override: "Brak Javy" });
      expect(shown()).toContain("nieudane sprawdzenie · zmiana przyjęta bez udanego sprawdzenia");
    });

    it("keeps too long notes whole, says how long they are and does not send them", () => {
      const task = { id: "1", fromSource: "claude-desktop", toSource: "codex", kind: "tests", background: true, state: "failed", failure: "check", decision: "wait", place: "C:/copy" };
      act(() => push({ ...STATE, tasks: parseTasks([task]) }));
      const states = () => [button("Przyjmij mimo to").disabled, button("Odeślij").disabled];
      const field = () => container.querySelector<HTMLInputElement>(".decide input");
      write(".decide input", "a".repeat(OVERRIDE_LIMIT));
      expect(states()).toEqual([false, false]);
      write(".decide input", "a".repeat(OVERRIDE_LIMIT + 1));
      expect(states()).toEqual([true, false]);
      expect(textOf(".decide")).toContain("Znaki: 2001. Powód przyjęcia może ich mieć najwyżej 2000.");
      write(".decide input", "a".repeat(TEXT_LIMIT + 1));
      expect(states()).toEqual([true, true]);
      expect(textOf(".decide")).toContain("Znaki: 6001. Uwagi mogą ich mieć najwyżej 6000.");
      expect(field()?.value).toHaveLength(TEXT_LIMIT + 1);
      expect(field()?.hasAttribute("maxlength")).toBe(false);
    });

    it("shows the role and report of a delegated task and lets the user decide about its change", () => {
      const task = {
        id: "1", from: "a", fromSource: "claude-desktop", to: "b", toSource: "codex", kind: "tests",
        role: "example-role", rating: null,
        text: "Test the cart", state: "working", result: "Half done", returned: true, hops: 1, background: true, cwd: "",
        parentId: null, rootId: "1", delegate: false, children: 0,
        wanted: null, flow: "f", pool: "tests", brief: "", check: "", output: "", share: [], notes: "", difficulty: null, failure: null, stopReason: null, earlier: "", failed: [], place: "", decision: null, rounds: 0,
        tokens: null, sentAt: 1000, startedAt: 1000, endedAt: null,
      } as const;
      const part = { ...task, id: "2", parentId: "1", from: "background:1", fromSource: "codex", toSource: "grok", text: "Part" } as const;
      act(() => push({ ...STATE, tasks: [task, part] }));
      expect(container.querySelectorAll(".at-work > .tasks > li")).toHaveLength(1);
      expect(container.querySelector(".tasks .parts li")?.textContent).toContain("część od Codex → Grok");
      act(() => push({ ...STATE, tasks: [part] }));
      expect(container.querySelector(".at-work > .tasks > li")?.textContent).toContain("część od Codex → Grok");
      act(() => push({ ...STATE, tasks: [task] }));
      expect(container.querySelector(".tasks")?.textContent).toContain("Claude Desktop → Codex · testy");
      expect(container.querySelector(".tasks")?.textContent).toContain("example-role");
      expect(textOf(".at-work .order > pre")).toBe("Test the cart");
      expect(textOf(".at-work .report")).toContain("Half done");
      click(".at-work > .tasks button");
      expect(api.cancelTask).toHaveBeenCalledWith("1");
      act(() => push({ ...STATE, tasks: [{ ...task, id: "2", state: "queued" }] }));
      click(".at-work > .tasks button");
      expect(api.cancelTask).toHaveBeenCalledWith("2");
      act(() => push({ ...STATE, tasks: [{ ...task, state: "done", decision: "wait", place: "C:/copy", tokens: 26_386, endedAt: 60_000 }] }));
      expect(container.querySelector(".tasks")?.textContent).toMatch(/testy · 59 s · 26.+tokenów · zmiana czeka na decyzję · example-role/u);
      act(() => button("Przyjmij").click());
      act(() => button("Odrzuć").click());
      expect(api.decideChange.mock.calls).toEqual([["1", "accept"], ["1", "reject"]]);
      expect(button("Odeślij").disabled).toBe(true);
      write(".decide input", "Dodaj ceny");
      act(() => button("Odeślij").click());
      expect(api.decideChange).toHaveBeenLastCalledWith("1", "redo", "Dodaj ceny");
      act(() => push({ ...STATE, tasks: [{ ...task, state: "failed", failure: "check", decision: "wait", place: "C:/copy", endedAt: 60_000 }] }));
      expect(button("Przyjmij mimo to").disabled).toBe(false);
      expect(button("Odrzuć").disabled).toBe(false);
      expect(container.querySelector(".decide")?.textContent).toContain("Sprawdzenie nie przeszło");
      const newer = Array.from({ length: 9 }, (_, index) => ({ ...task, id: String(index + 2), state: "done", endedAt: 2000 }) as const);
      act(() => push({ ...STATE, tasks: [{ ...task, state: "done", decision: "wait", endedAt: 60_000 }, ...newer] }));
      expect(container.querySelectorAll(".home > .waiting > .tasks > li")).toHaveLength(1);
      expect(container.querySelectorAll(".folded > .ended > ul > li")).toHaveLength(9);
      expect(container.querySelectorAll(".decide")).toHaveLength(1);
      act(() => push({ ...STATE, tasks: [{ ...task, state: "failed", failure: "limit", endedAt: 305_000 }] }));
      expect(container.querySelector(".tasks")?.textContent).toContain("5 min 4 s · koniec limitu");
      act(() => push({ ...STATE, tasks: [{ ...task, state: "failed", failure: "check", stopReason: "max-turns", endedAt: 305_000 }] }));
      expect(container.querySelector(".tasks")?.textContent).toContain("5 min 4 s · limit tur");
      expect(container.querySelector(".tasks")?.textContent).not.toContain("nieudane sprawdzenie");
      act(() => push({ ...STATE, tasks: [{ ...task, state: "failed", failure: "check", stopReason: "no-report", decision: "wait", place: "C:/copy", endedAt: 305_000 }] }));
      expect(container.querySelector(".tasks")?.textContent).toContain("5 min 4 s · brak raportu końcowego · zmiana czeka na decyzję");
      expect(container.querySelector(".tasks")?.textContent).not.toContain("nieudane sprawdzenie");
      expect(button("Przyjmij").disabled).toBe(true);
      expect(container.querySelector(".decide")?.textContent).toContain("nie ma udanego sprawdzenia");
    });
  });

  describe("results", () => {
    beforeEach(() => act(async () => button("Zużycie i wyniki").click()));

    const pressInStats = (label: string) =>
      act(() => [...container.querySelectorAll<HTMLElement>(".stats button")].find(({ textContent }) => textContent === label)?.click());

    it("counts a missing final report apart from failed checks", () => {
      const run = { at: Date.now(), source: "codex", pool: "tests", moved: false, ms: 1000, tokens: null } as const;
      const runs = [{ ...run, failure: "no-report" }, { ...run, failure: "check" }] as const;
      act(() => push({ ...STATE, history: { ...STATE.history, runs } }));
      expect(container.querySelector(".stats")?.textContent).toContain("Nieukończone: nieudane sprawdzenie 1, brak raportu końcowego 1");
    });

    it("shows how agents and pools did", () => {
      const at = Date.now();
      const run = { at, source: "codex", pool: "tests", failure: null, moved: false, ms: 59_000, tokens: 20_000 } as const;
      const history = {
        runs: [run, { ...run, failure: "limit", moved: true, tokens: null }, { ...run, at: at - 10 * 86_400_000, source: "grok", pool: "Menu", ms: 7_500_000 }],
        decisions: [{ at, source: "codex", pool: "tests", verdict: "accept" }],
        answers: [{ at, answer: "expired", ms: 45_000 }],
        kept: [{ at, source: "claude-desktop", reason: "needs the local venv" }],
      } as const;
      expect(container.querySelector(".stats")?.textContent).toContain("Jeszcze nie ma wyników");
      act(() => push({ ...STATE, history }));
      const stats = () => container.querySelector(".stats")?.textContent ?? "";
      expect(stats()).toMatch(/Codex1\/21\/159 s20.+1Nieukończone: koniec limitu 1/u);
      expect(stats()).toContain("bez odpowiedzi w porę 1. Typowe czekanie: 45 s");
      expect(stats()).toMatch(/Podagenci poza routerem: 1.+Claude.+needs the local venv/u);
      pressInStats("30 dni");
      expect(stats()).toContain("Grok1/1—2 h 5 min");
      pressInStats("zbiornik");
      expect(stats()).toContain("testy1/2");
      expect(stats()).toContain("Menu1/1");
    });
  });

  describe("setup", () => {
    it("suggests a flow from the connected tools and opens it", () => {
      act(() => push(LINKED));
      openTab("Router");
      expect(container.querySelector(".suggestion")?.textContent).toContain("testy: ");
      expect(container.querySelector(".suggestion")?.textContent).toContain("dowolne: ");
      click(".suggestion button");
      expect(saved().flows.at(-1)?.pools).toHaveLength(5);
      expect(saved().active).toBe(saved().flows.at(-1)?.id);
      expect(textOf('.flows [aria-pressed="true"]')).toBe("● Proponowany");
      expect(container.querySelectorAll(".pool")).toHaveLength(5);
      act(() => push({ ...STATE, connected: { claude: false, codex: false, grok: false, opencode: false } }));
      expect(container.querySelector(".suggestion")).toBeNull();
    });

    it("opens the config file", () => {
      openTab("Ustawienia");
      click(".settings > button");
      expect(api.openConfig).toHaveBeenCalledTimes(1);
    });
  });

  it("moves between tabs with the arrow keys, Home and End and shows waiting approvals", () => {
    expect(container.querySelector("#tab-home b")?.textContent).toBe("2");
    const press = (key: string) =>
      act(() => {
        container.querySelector(".tabs")?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    press("ArrowLeft");
    expect(document.activeElement?.id).toBe("tab-settings");
    press("ArrowRight");
    press("Enter");
    expect(container.querySelector('[aria-selected="true"]')?.id).toBe("tab-home");
    press("End");
    expect(document.activeElement?.id).toBe("tab-settings");
    press("Home");
    expect(document.activeElement?.id).toBe("tab-home");
  });

  describe("long session list", () => {
    const many = (count: number, extra: Partial<Session> = {}): Session[] =>
      Array.from({ length: count }, (_, index) => ({
        id: `codex:${extra.inactive === true ? "old" : "new"}${index}`, source: "codex", cwd: `/src/p${index}`, state: "idle", tasks: [], whips: 0, armed: false,
        lastSeen: index, transcript: "", quietMinutes: 0, ...extra,
      }));
    const show = (sessions: readonly Session[]) => act(() => push({ ...STATE, approvals: [], sessions }));
    const names = (selector: string) => [...container.querySelectorAll(`${selector} > li > .who > strong`)].map(({ textContent }) => textContent);
    const active = ".at-work > .sessions";
    const inFold = (title: string) => [...(folded(title)?.querySelectorAll(".sessions > li > .who > strong") ?? [])].map(({ textContent }) => textContent);

    it.each([
      [0, 0, null],
      [10, 10, null],
      [11, 10, "Pokazano 10 z 11"],
      [200, 10, "Pokazano 10 z 200"],
    ])("shows at most ten of %i sessions, at work and finished", (count, shown, note) => {
      show(many(count, { state: "working" }));
      expect(names(active)).toHaveLength(shown);
      expect(container.querySelector(".at-work > .more output")?.textContent ?? null).toBe(note);
      expect(container.querySelector(".folded > .ended")).toBeNull();
      show(many(count));
      expect(names(active)).toEqual([]);
      expect(inFold("Zakończone sesje")).toHaveLength(shown);
      expect(folded("Zakończone sesje")?.querySelector(".more output")?.textContent ?? null).toBe(note);
    });

    it("keeps a long quiet working session in view next to many newer finished ones", () => {
      show([...many(200, { lastSeen: 500 }), ...many(1, { id: "codex:quiet", cwd: "/src/quiet", state: "working", lastSeen: 1, quietMinutes: 95 })]);
      expect(names(active)).toEqual(["quiet"]);
      expect(textOf(active)).toContain("cisza od minut: 95");
      expect(folded("Zakończone sesje")?.querySelector("summary")?.textContent).toBe("Zakończone sesje: 200");
    });

    it("shows ten more at a time and moves the focus to the first new one", () => {
      show(many(25, { state: "working" }));
      act(() => button("Pokaż więcej").click());
      expect(names(active)).toHaveLength(20);
      expect(document.activeElement?.querySelector("strong")?.textContent).toBe("p14");
      act(() => button("Pokaż więcej").click());
      expect(names(active)).toHaveLength(25);
      expect(container.querySelector(".at-work > .more button")).toBeNull();
      expect(textOf(".at-work > .more output")).toBe("Pokazano 25 z 25");
      speak("en");
      expect(textOf(".at-work > .more output")).toBe("Showing 25 of 25");
    });

    it("starts with sessions at work or waiting, then the newest", () => {
      const work = { id: "codex:work", cwd: "/src/work", lastSeen: 0 };
      show([...many(3), ...many(1, { ...work, state: "waiting" }), ...many(1, { ...work, id: "codex:busy", cwd: "/src/busy", state: "working", lastSeen: 1 })]);
      expect(names(active)).toEqual(["busy", "work"]);
      expect(inFold("Zakończone sesje")).toEqual(["p2", "p1", "p0"]);
    });

    it("keeps inactive sessions in a closed section with their number", () => {
      show([...many(2), ...many(12, { state: "working", inactive: true })]);
      expect(inFold("Zakończone sesje")).toEqual(["p1", "p0"]);
      expect(textOf(".at-work > .empty")).toBe("Nikt teraz nie pracuje.");
      const section = folded("Nieaktywne sesje");
      expect(section?.hasAttribute("open")).toBe(false);
      expect(section?.querySelector("summary")?.textContent).toBe("Nieaktywne sesje: 12");
      expect(section?.querySelector("em")?.textContent).toBe("nieaktywna");
      expect(section?.querySelectorAll(".working")).toHaveLength(0);
      act(() => section?.querySelector("summary")?.click());
      expect(section?.hasAttribute("open")).toBe(true);
      expect(inFold("Nieaktywne sesje")).toHaveLength(10);
      act(() => button("Pokaż więcej").click());
      expect(inFold("Nieaktywne sesje")).toHaveLength(12);
      expect(container.querySelector('.agent-counts output[aria-label="Wszyscy agenci"]')?.textContent).toBe("Wszyscy agenci: 2");
    });
  });

  it("explains an empty dashboard", () => {
    act(() => push({ ...STATE, sessions: [], approvals: [] }));
    expect(textOf(".waiting")).toContain("Nic nie czeka.");
    expect(textOf(".at-work > .empty")).toContain("Podłącz narzędzie w zakładce Ustawienia");
    expect(container.querySelector(".folded > .ended")).toBeNull();
    expect(container.querySelector("#tab-home b")).toBeNull();
  });
});

it("says that it is loading until the first state comes", async () => {
  api.getState.mockReturnValueOnce(new Promise<AppState>(() => {}));
  await mount(<App />);
  expect(textOf('.panel [role="status"]')).toBe("Wczytuję…");
  act(() => push(STATE));
  expect(container.querySelector(".home")).not.toBeNull();
});

describe("approval card in the panel", () => {
  beforeEach(() => mount(<App />));

  it.each([
    ["Zgoda", "allow"],
    ["Odmowa", "deny"],
    ["Odpowiem w narzędziu", "pass"],
  ])("blocks an accidental click, then sends %s", (label, choice) => {
    expect(button(label).disabled).toBe(true);
    act(() => vi.advanceTimersByTime(600));
    act(() => button(label).click());
    expect(api.decide).toHaveBeenCalledWith("1", choice);
  });

  it("lets the user open and scroll the full role text by keyboard, in Polish and English, without answering", () => {
    const role = { name: "example-role", text: `Check the cart. ${"x".repeat(3000)} The end.` };
    act(() => push({ ...STATE, approvals: [{ ...approval, role }, { ...approval, id: "2" }] }));
    const [withRole, without] = container.querySelectorAll(".approval");
    const details = withRole?.querySelector("details");
    const summary = details?.querySelector("summary");
    expect(details?.open).toBe(false);
    expect(summary?.textContent).toBe("Pełna treść roli: example-role");
    act(() => summary?.click());
    expect(details?.open).toBe(true);
    const full = details?.querySelector<HTMLElement>('[role="region"]');
    expect(full?.textContent).toBe(role.text);
    expect(full?.getAttribute("aria-label")).toBe("Pełna treść roli: example-role");
    act(() => full?.focus());
    expect(document.activeElement).toBe(full);
    expect(without?.querySelector("details")).toBeNull();
    expect(api.decide).not.toHaveBeenCalled();
    speak("en");
    expect(container.querySelector(".approval summary")?.textContent).toBe("Full role text: example-role");
  });
});

describe("desktop catgirl", () => {
  const onDesktop: AppState = { ...STATE, settings: { ...STATE.settings, desktop: true } };
  const pointer = (type: string, x: number, y: number) =>
    act(() => {
      dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0 }));
      vi.advanceTimersByTime(40);
    });

  it("leaves the panel when she walks on the desktop", async () => {
    await mount(<App />);
    expect(container.querySelector(".overseer")).not.toBeNull();
    act(() => push(onDesktop));
    expect(container.querySelector(".overseer")).toBeNull();
  });

  it("catches the mouse only over herself and opens the panel on a click", async () => {
    const screen = { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(screen as DOMRect);
    await mount(<DesktopCat />);
    act(() => push({ ...onDesktop, settings: { ...onDesktop.settings, walking: false } }));
    act(() => vi.advanceTimersByTime(3000));
    const floor = innerHeight - 3;
    pointer("pointermove", 600, 20);
    expect(api.catchMouse).not.toHaveBeenCalledWith(true);
    pointer("pointermove", 120, floor - 40);
    expect(api.catchMouse).toHaveBeenLastCalledWith(true);
    pointer("pointerdown", 120, floor - 40);
    pointer("pointerup", 121, floor - 40);
    expect(api.openPanel).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(2000));
    pointer("pointerdown", 120, floor - 40);
    pointer("pointermove", 300, 200);
    pointer("pointerup", 300, 200);
    expect(api.openPanel).toHaveBeenCalledTimes(1);
    pointer("pointermove", 900, 5);
    expect(api.catchMouse).toHaveBeenLastCalledWith(false);
    measured.mockRestore();
  });

  it("runs to strike on the desktop floor after a real crack", async () => {
    const send = vi.spyOn(Roamer.prototype, "send");
    await mount(<DesktopCat />);
    act(() => push({ ...onDesktop, cracks: 2, whipped: "a" }));
    expect(send).toHaveBeenCalledWith({ ratio: 0.4, strike: true, real: true, session: "a" });
    send.mockRestore();
  });
});

describe("whip sound", () => {
  it.each([
    [true, 1],
    [false, 0],
  ])("follows the setting %s", async (sound, times) => {
    const start = vi.fn<(when: number) => void>();
    const close = vi.fn<() => Promise<void>>(() => Promise.resolve());
    class FakeNode extends EventTarget {
      start = start;
      connect(next: unknown): unknown {
        return next;
      }
    }
    class FakeContext {
      sampleRate = 100;
      currentTime = 0;
      destination = {};
      close = close;
      createBuffer(): object {
        return { copyToChannel: () => {} };
      }
    }
    vi.stubGlobal("AudioContext", FakeContext);
    for (const name of ["AudioBufferSourceNode", "BiquadFilterNode", "GainNode"]) {
      vi.stubGlobal(name, FakeNode);
    }
    await mount(<App />);
    start.mockClear();
    act(() => push({ ...STATE, cracks: 2, settings: { ...STATE.settings, sound } }));
    expect(start).toHaveBeenCalledTimes(times);
  });
});

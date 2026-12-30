import { limitNotices, notices, type Notice } from "./notices.ts";
import { initialLang, isLang, type Lang } from "../src/i18n.ts";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, shell, Tray } from "electron";
import { currentLimits, LIMITS_EVERY_MS, retainReadings, validReadings, type Readings } from "../src/core/limits.ts";
import { quietly } from "../src/core/quietly.ts";
import { Router } from "../src/core/router.ts";
import { addToShift, currentShift, type Counter } from "../src/core/shift.ts";
import { REFRESH_EVERY_MS, Supervisor } from "../src/core/supervisor.ts";
import { checkLine, isAllowedCommand } from "../src/core/settings.ts";
import { AUTHOR_URL, REPO_URL } from "../src/keys.ts";
import { CLIENTS, type AppState, type Choice, type Client, type Source } from "../src/core/types.ts";
import {
  addRouter,
  configPath,
  connect,
  connectAll,
  connections,
  disconnect,
  hasNode,
  NO_NODE,
  refreshHook,
  upgradeHooks,
  routerCommand,
  routerConnections,
  runCommand,
  type Places,
} from "./integrations.ts";
import { loginStart, runsHeadless, startsHidden, toolsToConnect, writeEntry } from "./autostart.ts";
import { CatWindow } from "./cat-window.ts";
import { ConfigFile } from "./config.ts";
import { clearCommitCopies, findCommit, forgetChange, keepPrograms, leftNote, readChange, settleChange, startJob } from "./jobs.ts";
import { ProgramFile } from "./programs.ts";
import { Notifier } from "./notify.ts";
import { ProjectNames } from "./projects.ts";
import { createBridgeServer, dropSession, forgetClosed, listen, screenSpawn, settleLimits } from "./server.ts";
import { keeper, readStored, TaskFile, writeJson } from "./store.ts";
import { foreignRows, parsePrices, reportOf, type Prices, type UsageReport } from "../src/core/usage.ts";
import { keepUsage, readCcSwitch, readClaudeLimit, readCodexLimit, readGrokLimit, UsageLogs, type LoggedClient } from "./usage.ts";
import { loginPath } from "./shell-path.ts";
import { writtenAt } from "./transcript.ts";
import { quitAfter } from "./shutdown.ts";
import { SessionWindows } from "./windows.ts";
import { repoOfWorktree } from "./worktree.ts";

const APPROVAL_WAIT_MS = 60_000;
const ROUTER_WAIT_MS = 45_000;
const LONG_WAIT_MS = 4 * 60_000;
const JOB_LIMIT_MS = 90 * 60_000;
const CHECK_LIMIT_MS = 20 * 60_000;
const SHUTDOWN_LIMIT_MS = 15_000;
const USAGE_EVERY_MS = 10 * 60_000;
const USAGE_FOR_MS = 31 * 24 * 60 * 60_000;
const PRICES_FOR_MS = 24 * 60 * 60_000;
const PRICES_URL = "https://models.dev/api.json";
const headless = runsHeadless(process.argv);
if (headless) {
  process.on("uncaughtException", (error) => {
    console.error(`Whipster stopped: ${String(error)}`);
    app.exit(1);
  });
  process.on("SIGTERM", () => app.quit());
}
const root = app.getAppPath();
const preload = join(root, "dist-electron", "preload.cjs");
const places: Places = {
  home: process.env.WHIPSTER_PERSON ?? homedir(),
  data: process.env.WHIPSTER_HOME ?? join(homedir(), ".whipster"),
  bridge: join(root, "bridge"),
};
const usageFile = join(places.data, "usage.json");
const shiftFile = join(places.data, "shift.json");
const sessionsFile = join(places.data, "sessions.json");
const runsFolder = join(places.data, "runs");

const config = new ConfigFile(places.data, places.bridge);
let shift = currentShift(readStored(shiftFile), Date.now());
const saveShift = keeper(shiftFile, () => shift, undefined, (problem) => {
  if (problem !== null) {
    console.error(`${shiftFile} could not be saved: ${problem}`);
  }
});
let connected = connections(places.home);
let readings: Readings = {};
let prices: Prices = {};
let pricesAt = 0;
let routerConnected = routerConnections(places.home);
const newNotices = notices();
const notifier = new Notifier({ command: () => config.notify, folder: places.data, log: (line) => console.error(line) });
const shown = new Set<Notification>();
let language: Lang | undefined;
let quitting = false;
let panel: BrowserWindow | null = null;
let tray: Tray | null = null;
let cat: CatWindow | null = null;

const windows = new SessionWindows(process.platform);
const projects = new ProjectNames(broadcast);
const usageLogs = new UsageLogs(places.home);
const supervisor = new Supervisor({
  settings: () => config.settings,
  onChange: broadcast,
  onCount: count,
  now: Date.now,
  waitMs: APPROVAL_WAIT_MS,
  screen: (session) => screenSpawn(session, { windows, router }),
  keepLocal: (session, reason) => router.keepLocal(session, reason),
  handOver: (session, lastMessage, waitsForUser) => router.onStop(session, lastMessage, waitsForUser),
  isAlive: (id) => windows.isTracked(id),
  hasTask: (id) => router.hasTask(id),
  onForget: (id) => dropSession(id, { windows, router }),
  headless,
});
const taskFile = new TaskFile(join(places.data, "tasks.json"), () => router.saved(), broadcast);
keepPrograms(new ProgramFile(join(places.data, "programs.json")));
const judges = new Map<string, { client: Client; startedAt: number }>();
const router: Router = new Router({
  routing: () => config.routing,
  turbo: () => config.settings.turbo,
  runners: () => config.commands,
  roles: () => config.roles(),
  hash: (text) => createHash("sha256").update(text).digest("hex"),
  limits,
  refreshLimits,
  sessions: () => supervisor.snapshot().sessions,
  inScope: (session) => supervisor.inScope(session),
  realPath,
  repoOf: repoOfWorktree,
  findCommit,
  confirm: (session, { title, ...request }, signal) =>
    supervisor.confirm(session, { toolName: title, ...request }, waitMs(session.source), signal),
  isKnownCheck: (folder, check) => isAllowedCommand(config.settings, folder, check),
  rememberCheck: (folder, check) =>
    config.saveSettings({ ...config.settings, checks: [...config.settings.checks, checkLine(folder, check)] }),
  canLaunch: (client) => connected[client],
  launch: (job, finish, onPlace) => {
    if (job.judges) {
      judges.set(job.id, { client: job.client, startedAt: Date.now() });
      quietly(broadcast);
    }
    return startJob(
      job,
      { folder: runsFolder, runners: config.commands, timeoutMs: JOB_LIMIT_MS, checkTimeoutMs: CHECK_LIMIT_MS },
      (result) => {
        judges.delete(job.id);
        finish(result);
        if (!quitting && (job.judges || result.failure !== "limit")) {
          void refreshLimits();
        }
      },
      onPlace,
    );
  },
  readChange: (cwd, place, file) => readChange(runsFolder, cwd, place, file),
  forgetChange,
  settle: (cwd, place, verdict, seal) => settleChange(runsFolder, cwd, place, verdict, seal),
  leftNote,
  onChange: () => {
    taskFile.save();
    broadcast();
  },
  isStored: () => taskFile.isStored(),
  waitMs,
  now: Date.now,
  saved: taskFile.saved,
});

function waitMs(source: Source): number {
  return source.startsWith("claude") ? LONG_WAIT_MS : ROUTER_WAIT_MS;
}

function count(counter: Counter, amount: number): void {
  shift = addToShift(shift, counter, amount, Date.now());
  saveShift();
}

function limits(): AppState["limits"] {
  return currentLimits(readings, config.routing.typed, Date.now());
}

function onTurnEnd(_client: Client, outOfLimit: boolean): void {
  if (outOfLimit) {
    void refreshLimits();
  }
}

function checkLimits(): void {
  const back = settleLimits({ bindings: sessionsFile, windows, supervisor }, readings);
  notify(limitNotices(projects.label(back), currentLanguage()));
}

async function refreshLimits(): Promise<void> {
  const readers = { claude: readClaudeLimit, codex: readCodexLimit, grok: readGrokLimit };
  const wanted = (["claude", "codex", "grok"] as const).filter((client) => connected[client]);
  const found = await Promise.all(
    wanted.map(async (client) => [client, await readers[client](places.data).catch(() => null)] as const),
  );
  readings = retainReadings(readings, found);
  checkLimits();
  router.dispatch();
  broadcast();
}

async function loadPrices(): Promise<void> {
  if (Date.now() - pricesAt < PRICES_FOR_MS) {
    return;
  }
  try {
    const response = await fetch(PRICES_URL, { signal: AbortSignal.timeout(15_000) });
    prices = parsePrices(await response.json());
    pricesAt = Date.now();
  } catch {
    pricesAt = 0;
  }
}

async function usage(): Promise<UsageReport> {
  const since = Date.now() - USAGE_FOR_MS;
  const clients = (["claude", "codex"] as const satisfies readonly LoggedClient[]).filter((client) => connected[client]);
  const [entries] = await Promise.all([usageLogs.read(clients, since), loadPrices()]);
  const ledger = keepUsage(usageFile, entries, prices, since);
  return { rows: reportOf(ledger, prices, foreignRows(readCcSwitch(places.home), prices)), at: Date.now() };
}

function realPath(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

function tasksWithJudges(): AppState["tasks"] {
  const tasks = router.snapshot();
  if (judges.size === 0) {
    return tasks;
  }
  const visible = tasks.slice();
  for (const [index, task] of tasks.entries()) {
    const judge = judges.get(task.id);
    if (judge !== undefined) {
      visible[index] = { ...task, judge };
    }
  }
  return visible;
}

function state(): AppState {
  const { sessions, ...watched } = supervisor.snapshot();
  return {
    ...watched,
    sessions: projects.label(sessions),
    settings: config.settings,
    configProblem: config.problem,
    damagedTasks: taskFile.damaged,
    unreadTasks: taskFile.unread,
    unsavedTasks: taskFile.unsaved,
    connected,
    routerConnected,
    routing: config.routing,
    limits: limits(),
    readings: validReadings(readings, Date.now()),
    tasks: projects.label(tasksWithJudges()),
    backlog: projects.label(router.later()),
    history: router.past(),
    shift: currentShift(shift, Date.now()),
  };
}

function broadcast(): void {
  const current = state();
  cat?.sync(!quitting && current.settings.desktop);
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send("state", current);
  }
  notify(newNotices(current, currentLanguage()));
}

function currentLanguage(): Lang {
  return language ?? initialLang(null, app.getPreferredSystemLanguages());
}

function notify(fresh: readonly Notice[]): void {
  notifier.send(fresh.map(({ message }) => message));
  if (headless || fresh.length === 0 || (panel?.isVisible() === true && panel.isFocused())) {
    return;
  }
  panel?.flashFrame(true);
  if (Notification.isSupported()) {
    for (const { title, body } of fresh) {
      const notice = new Notification({ title, body });
      shown.add(notice);
      notice.on("click", openPanel);
      notice.on("close", () => shown.delete(notice));
      notice.show();
    }
  }
}

function openPanel(): void {
  const shown = panel ?? createPanel();
  shown.show();
  shown.focus();
}

function createPanel(): BrowserWindow {
  const created = new BrowserWindow({
    width: 980,
    height: 820,
    title: "Whipster",
    icon: join(root, "dist", "icon.png"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload,
      autoplayPolicy: "no-user-gesture-required",
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  created.on("focus", () => created.flashFrame(false));
  created.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      created.hide();
    }
  });
  created.on("closed", () => {
    panel = null;
  });
  void created.loadFile(join(root, "dist", "index.html"));
  panel = created;
  return created;
}

function applyLoginStart(): void {
  const { startAtLogin } = config.settings;
  const start = loginStart({
    platform: process.platform,
    packaged: app.isPackaged,
    enabled: startAtLogin,
    home: homedir(),
    appImage: process.env.APPIMAGE,
  });
  if (start.kind === "item") {
    app.setLoginItemSettings({ openAtLogin: start.openAtLogin, args: [...start.args] });
  } else if (start.kind === "entry") {
    writeEntry(start.file, start.content);
  }
}

async function applyLoginPath(): Promise<void> {
  process.env.PATH = (await loginPath(process.platform, process.env.SHELL)) ?? process.env.PATH;
}

async function connectListed(clients: readonly Client[]): Promise<void> {
  const problems = await connectAll(clients, places);
  problems.forEach((problem) => console.error(problem));
  connected = connections(places.home);
  routerConnected = routerConnections(places.home);
  const ready = clients.filter((client) => connected[client] && routerConnected[client]);
  if (ready.length > 0) {
    console.log(`Connected: ${ready.join(", ")}. Sessions started from now on use Whipster.`);
  }
  broadcast();
}

async function setConnected(client: Client, wanted: boolean): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: "question",
    buttons: ["OK", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: wanted ? `Connect Whipster to ${client}?` : `Disconnect Whipster from ${client}?`,
    detail: `This changes ${configPath(client, places.home)}`,
  });
  if (response !== 0) {
    return;
  }
  if (wanted && !(await hasNode(places.data))) {
    dialog.showErrorBox("Whipster", NO_NODE);
    return;
  }
  try {
    (wanted ? connect : disconnect)(client, places);
  } catch (error) {
    dialog.showErrorBox("Whipster", String(error));
  }
  connected = connections(places.home);
  routerConnected = routerConnections(places.home);
  broadcast();
}

async function setRouterConnected(client: Client, wanted: boolean): Promise<void> {
  if (client === "opencode") {
    await setConnected(client, wanted);
    return;
  }
  const command = routerCommand(client, wanted, places);
  const { response } = await dialog.showMessageBox({
    type: "question",
    buttons: ["OK", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: wanted ? `Let ${client} use the Whipster router?` : `Remove the Whipster router from ${client}?`,
    detail: `This runs:\n${command}`,
  });
  if (response !== 0) {
    return;
  }
  try {
    await (wanted ? addRouter(client, places) : runCommand(command, places.data));
  } catch (error) {
    dialog.showErrorBox("Whipster", String(error));
  }
  routerConnected = routerConnections(places.home);
  broadcast();
}

function registerIpc(): void {
  ipcMain.handle("get-state", state);
  ipcMain.on("language", (event, value: unknown) => {
    if (event.sender === panel?.webContents && typeof value === "string" && isLang(value)) {
      language = value;
    }
  });
  ipcMain.handle("decide", (_event, id: string, choice: Choice) => supervisor.decide(id, choice));
  ipcMain.handle("whip", (_event, id: string) => supervisor.whip(id));
  ipcMain.handle("show-session", (_event, id: string) => windows.show(id));
  ipcMain.handle("save-settings", (_event, value: unknown) => {
    config.saveSettings(value);
    applyLoginStart();
    router.dispatch();
    broadcast();
  });
  ipcMain.handle("set-connected", async (_event, client: Client, wanted: boolean) => {
    if (CLIENTS.includes(client)) {
      await setConnected(client, wanted);
    }
  });
  ipcMain.handle("set-router-connected", async (_event, client: Client, wanted: boolean) => {
    if (CLIENTS.includes(client)) {
      await setRouterConnected(client, wanted);
    }
  });
  ipcMain.handle("open-config", () => shell.openPath(config.path));
  ipcMain.handle("cancel-task", (_event, id: string) => router.cancel(id));
  ipcMain.handle("start-saved", (_event, id: string, seen: unknown) => router.startSaved(id, seen));
  ipcMain.handle("remove-saved", (_event, id: string) => router.removeSaved(id));
  ipcMain.handle("decide-change", (_event, id: string, verdict: unknown, notes: unknown, seen: unknown) => router.decideByUser(id, verdict, notes, seen));
  ipcMain.handle("refresh-limits", refreshLimits);
  ipcMain.handle("get-usage", usage);
  ipcMain.handle("open-panel", openPanel);
  ipcMain.handle("catch-mouse", (event, caught: unknown) => cat?.catchMouse(event.sender, caught === true));
  ipcMain.handle("save-routing", (_event, value: unknown) => {
    config.saveRouting(value);
    router.dispatch();
    broadcast();
  });
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(join(root, "dist", "icon.png")).resize({ width: 16, height: 16 }));
  tray.setToolTip("Whipster");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Panel", click: openPanel },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
  tray.on("click", openPanel);
}

async function start(): Promise<void> {
  const listed = headless ? toolsToConnect(process.argv) : [];
  app.setAppUserModelId(app.isPackaged ? "pl.tolemak.whipster" : "pl.tolemak.whipster.dev");
  await app.whenReady();
  refreshHook(places);
  upgradeHooks(places);
  void clearCommitCopies(runsFolder).catch(() => {});
  const token = randomBytes(32).toString("hex");
  const bridgeHash = createHash("sha256").update(readFileSync(join(places.bridge, "whipster-mcp.mjs"))).digest("hex");
  const port = await listen(createBridgeServer({ bindings: sessionsFile, supervisor, windows, router, token, bridgeHash, onTurnEnd }));
  writeJson(join(places.data, "bridge.json"), { port, token });
  registerIpc();
  app.on("before-quit", () => {
    taskFile.save();
    saveShift();
  });
  if (!headless) {
    createTray();
    cat = new CatWindow(preload, join(root, "dist", "cat.html"));
  }
  broadcast();
  config.watch(() => {
    router.dispatch();
    broadcast();
  });
  powerMonitor.on("suspend", () => supervisor.suspend());
  powerMonitor.on("resume", () => supervisor.resume());
  setInterval(() => {
    forgetClosed({ supervisor, windows, router });
    supervisor.refresh(writtenAt);
    checkLimits();
    notify(newNotices(state(), currentLanguage()));
  }, REFRESH_EVERY_MS);
  setInterval(() => void refreshLimits(), LIMITS_EVERY_MS);
  setInterval(() => void usage().catch(() => {}), USAGE_EVERY_MS);
  if (headless) {
    console.log(`Whipster runs without a window. Bridge on port ${port}, data in ${places.data}.`);
  } else {
    applyLoginStart();
    createPanel();
    if (!startsHidden(process.argv, app.getLoginItemSettings().wasOpenedAtLogin, config.settings.hideAtLogin)) {
      openPanel();
    }
  }
  await applyLoginPath();
  if (listed.length > 0) {
    await connectListed(listed);
  }
  void refreshLimits().finally(() => router.resume());
  void usage().catch(() => {});
}

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (url === REPO_URL || url === AUTHOR_URL) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  contents.on("will-navigate", (event) => event.preventDefault());
});
app.on("second-instance", (_event, argv) => {
  if (!headless && !runsHeadless(argv)) {
    openPanel();
  }
});
app.on(
  "before-quit",
  quitAfter(
    () => {
      quitting = true;
      notifier.stop();
      return router.shutdown(SHUTDOWN_LIMIT_MS);
    },
    () => app.quit(),
  ),
);
app.on("window-all-closed", () => {});

start().catch((error: unknown) => {
  if (headless) {
    console.error(`Whipster could not start: ${String(error)}`);
    app.exit(1);
    return;
  }
  dialog.showErrorBox("Whipster", String(error));
  app.quit();
});

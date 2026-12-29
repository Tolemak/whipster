import { timingSafeEqual } from "node:crypto";
import { lstatSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { normalize } from "../src/core/normalize.ts";
import { asObject, asString } from "../src/core/json.ts";
import { isInside } from "../src/core/policy.ts";
import { formatReply } from "../src/core/replies.ts";
import type { RouterTask } from "../src/core/ledger.ts";
import type { Caller, Router } from "../src/core/router.ts";
import { keyOf, type Supervisor } from "../src/core/supervisor.ts";
import { clientOf, parseWait, type Readings } from "../src/core/limits.ts";
import { readJson, writeJson } from "./store.ts";
import { CLIENTS, SOURCES, type Client, type Session } from "../src/core/types.ts";
import type { SessionWindows } from "./windows.ts";
import { belongsToFolder, copyOf, isOpening, repoOfWorktree } from "./worktree.ts";

const BODY_LIMIT = 4 * 1024 * 1024;
const MISMATCHED =
  "The Whipster bridge of this session is a different version than Whipster, so some parameters may be lost. Start a new session to load the current one.";
const WARNED_TOOLS: ReadonlySet<string> = new Set(["list_agents", "send_task"]);
export const ROUTER_PROGRAM = /whipster-mcp\.mjs"? [a-z]+$/u;

function authorized(request: IncomingMessage, token: string): boolean {
  const given = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return request.headers.origin === undefined && given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = chunk as Buffer;
    size += bytes.length;
    if (size > BODY_LIMIT) {
      throw new Error("body too large");
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface Bridge {
  readonly bindings?: string;
  readonly supervisor: Supervisor;
  readonly windows: SessionWindows;
  readonly router: Router;
  readonly token: string;
  readonly bridgeHash: string;
  readonly onTurnEnd: (client: Client, hitLimit: boolean) => void;
}

async function restoreBindings({ bindings, windows, supervisor }: Bridge): Promise<void> {
  if (!bindings) {
    return;
  }
  try {
    const { version, sessions } = readJson(bindings);
    if (version !== 1 || !Array.isArray(sessions)) {
      return;
    }
    const rows = sessions.map(asObject).map(({ id, cwd, folder, isSettled, pid, birth, lastSeen, limit }) => {
      const source = SOURCES.find((name) => asString(id).startsWith(name + ":"));
      if (!source || typeof id !== "string" || typeof cwd !== "string" || typeof folder !== "string" ||
        typeof isSettled !== "boolean" || typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0 ||
        typeof birth !== "string" || !birth || typeof lastSeen !== "number") {
        throw new Error("Invalid session binding");
      }
      return { id, source, cwd, folder, isSettled, pid, birth, lastSeen, limit: parseWait(limit) };
    });
    await windows.restore(rows);
    const missed = join(dirname(bindings), "sessions.missed");
    if (lstatSync(missed, { throwIfNoEntry: false })) {
      rows.forEach(({ id }) => windows.forget(id));
      writeJson(bindings, { version: 1, sessions: [] });
      unlinkSync(missed);
      return;
    }
    for (const { id, source, cwd, folder, isSettled, lastSeen, limit } of rows) {
      if (windows.isTracked(id)) {
        const status = limit === undefined ? ({ state: "idle", inactive: true } as const) : ({ state: "waiting", failure: "limit", limit } as const);
        supervisor.restore({ id, source, cwd, lastSeen, ...status, tasks: [], whips: 0, armed: false, transcript: "", quietMinutes: 0 }, { folder, isSettled });
      }
    }
  } catch {
    return;
  }
}

type Saved = Pick<Bridge, "bindings" | "windows" | "supervisor">;

/** The supervisors whose last write failed, so the file holds an older state. */
const unsaved = new WeakSet<Supervisor>();

/** Stores the sessions, those in `told` as already notified, and says whether the write succeeded. */
function saveBindings({ bindings, windows, supervisor }: Saved, told: ReadonlySet<string> = new Set()): boolean {
  if (!bindings) {
    return true;
  }
  const sessions = supervisor.snapshot().sessions.flatMap(({ id, cwd, lastSeen, limit }) => {
    const owner = windows.identity(id);
    const opening = supervisor.opening(id);
    const wait = limit && told.has(id) ? { ...limit, isTold: true } : limit;
    return owner && opening ? [{ id, cwd, lastSeen, limit: wait, ...opening, ...owner }] : [];
  });
  try {
    writeJson(bindings, { version: 1, sessions });
    unsaved.delete(supervisor);
    return true;
  } catch {
    unsaved.add(supervisor);
    return false;
  }
}

/**
 * Returns the sessions to notify that their limit is back. They are stored as notified first, so a restart does not
 * return them again. After a failed write it returns none, and the next call tries again.
 */
export function settleLimits(saved: Saved, readings: Readings): readonly Session[] {
  const { supervisor } = saved;
  const changed = supervisor.checkLimits(readings);
  const back = supervisor.snapshot().sessions.filter(({ limit }) => limit?.isBack === true && !limit.isTold);
  if (changed.length === 0 && back.length === 0 && !unsaved.has(supervisor)) {
    return [];
  }
  const told = new Set(back.map(({ id }) => id));
  if (!saveBindings(saved, told)) {
    return [];
  }
  supervisor.markTold(told);
  return back;
}

export function dropSession(id: string, { windows, router }: Pick<Bridge, "windows" | "router">): void {
  router.drop(id);
  windows.forget(id);
}

export function forgetClosed({ supervisor, windows, router }: Pick<Bridge, "supervisor" | "windows" | "router">): void {
  for (const { id } of supervisor.snapshot().sessions) {
    if (windows.isClosed(id)) {
      dropSession(id, { windows, router });
      supervisor.forget(id);
    }
  }
}

export async function screenSpawn(session: Session, { windows, router }: Pick<Bridge, "windows" | "router">): Promise<string | null> {
  const reason = router.screen(session);
  return reason !== null && (await windows.hosts(session.id, ROUTER_PROGRAM)) ? reason : null;
}

function sessionsOf(client: Client, { supervisor }: Bridge): readonly Session[] {
  return supervisor.snapshot().sessions.filter(({ source }) => clientOf(source) === client);
}

function callersOf(ids: readonly string[] | null, owners: ReadonlyMap<string, string>, sessions: readonly Session[], cwd: string, windows: SessionWindows): readonly Session[] {
  const same = new Set(sessions.map(({ id }) => id).filter((id) => owners.get(id) === windows.ownerOf(id)));
  const isCurrent = ids?.length === 0 ? same.size === sessions.length : ids?.every((id) => same.has(id));
  if (ids === null || !isCurrent) {
    return [];
  }
  const near = sessions.filter((session) =>
    ids.length === 0 ? isInside(session.cwd, cwd) && !windows.isTracked(session.id) : ids.includes(session.id),
  );
  const here = near.filter((session) => isInside(session.cwd, cwd) && isInside(cwd, session.cwd));
  const found = ids.length === 1 ? near : here;
  return found.length === 1 ? found : near;
}

function runSession({ to, toSource, cwd, scope }: RouterTask): Caller {
  const session: Session = { id: to, source: toSource, cwd, state: "working", tasks: [], whips: 0, armed: false, lastSeen: Date.now(), transcript: "", quietMinutes: 0 };
  return scope === undefined ? session : { ...session, scope };
}

interface Reply {
  readonly text: string;
  readonly error: boolean;
}

function withWarning(reply: Reply, client: Client, payload: unknown, bridgeHash: string): Reply {
  const { run, tool, hash } = asObject(payload);
  const isExempt = client === "opencode" || run !== undefined || !WARNED_TOOLS.has(asString(tool));
  return isExempt || hash === bridgeHash ? reply : { ...reply, text: `${reply.text}\n${MISMATCHED}` };
}

async function route(client: Client, payload: unknown, bridge: Bridge, signal: AbortSignal): Promise<Reply> {
  const raw = asObject(payload);
  if (raw.run !== undefined) {
    const task = bridge.router.taskOfRun(asString(raw.run), client);
    return task === null
      ? { text: "The access of this run is no longer valid. Do it yourself.", error: true }
      : bridge.router.call({ ...runSession(task), workdir: copyOf(task.cwd, asString(raw.cwd), task.place) }, asString(raw.tool), asObject(raw.args), signal);
  }
  forgetClosed(bridge);
  const owners = new Map(sessionsOf(client, bridge).map(({ id }) => [id, bridge.windows.ownerOf(id)]));
  const ids = await bridge.windows.match(Number(raw.pid), [...owners.keys()]);
  forgetClosed(bridge);
  const found = callersOf(ids, owners, sessionsOf(client, bridge), asString(raw.cwd), bridge.windows);
  const [match] = found;
  if (match === undefined || found.length > 1) {
    if (raw.tool === "send_task") {
      found.forEach(({ id }) => bridge.router.release(id));
    }
    return { text: "Whipster cannot tell which session this is. Send one more message in this session. If that doesn't help, connect the tool in Whipster and start a new session.", error: true };
  }
  const session = bridge.supervisor.notice(match);
  const opened = bridge.supervisor.openingOf(session.id, asString(raw.cwd), isOpening);
  saveBindings(bridge);
  const away = repoOfWorktree(session.cwd) === null ? session : { ...session, home: opened };
  const caller = belongsToFolder(session.cwd, opened) ? { ...session, root: opened } : away;
  return bridge.router.call(caller, asString(raw.tool), asObject(raw.args), signal);
}

async function answer(
  request: IncomingMessage,
  bridge: Bridge,
  signal: AbortSignal,
  ready: Promise<void>,
): Promise<{ status: number; body: string }> {
  const { supervisor, windows, router, token } = bridge;
  const client = CLIENTS.find((name) => request.url === `/hook/${name}` || request.url === `/router/${name}`);
  if (!authorized(request, token)) {
    return { status: 401, body: "" };
  }
  if (client === undefined || request.method !== "POST") {
    return { status: 404, body: "" };
  }
  const payload: unknown = JSON.parse(await readBody(request));
  await ready;
  if (request.url === `/router/${client}`) {
    const reply = await route(client, payload, bridge, signal);
    return { status: 200, body: JSON.stringify(withWarning(reply, client, payload, bridge.bridgeHash)) };
  }
  const event = normalize(client, String(request.headers["x-entrypoint"] ?? ""), payload);
  if (event !== null) {
    if (await windows.remember(keyOf(event), event.pid, event.kind === "start")) {
      supervisor.reopen(keyOf(event));
    }
    for (const id of windows.confirm(keyOf(event))) {
      windows.forget(id);
      supervisor.forget(id);
    }
    if (event.kind === "stop" || event.kind === "limit" || event.kind === "error") {
      bridge.onTurnEnd(client, event.kind === "limit");
    }
    if (event.kind === "limit") {
      router.limitHit(keyOf(event));
    }
    if (event.kind === "prompt" && !event.fromWhipster) {
      router.renew(keyOf(event));
    }
    if (event.kind === "spawn") {
      forgetClosed(bridge);
    }
    if (event.kind === "end") {
      dropSession(keyOf(event), { windows, router });
    }
  }
  const pending = event === null ? null : supervisor.handle(event, signal);
  saveBindings(bridge);
  const reply = pending === null ? null : formatReply(client, await pending);
  return { status: 200, body: reply === null ? "" : JSON.stringify(reply) };
}

export function createBridgeServer(bridge: Bridge): Server {
  const ready = restoreBindings(bridge);
  return createServer((request, response) => {
    const gone = new AbortController();
    response.on("close", () => gone.abort());
    answer(request, bridge, gone.signal, ready).then(
      ({ status, body }) => response.writeHead(status, { "content-type": "application/json" }).end(body),
      () => response.writeHead(400).end(),
    );
  });
}

export function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
}

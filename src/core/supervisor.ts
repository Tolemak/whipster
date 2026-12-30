import type { Answer } from "./history.ts";
import { asString } from "./json.ts";
import { clientOf, updateWait, waitFrom, type Readings } from "./limits.ts";
import { QUIET_AFTER_MINUTES, REMIND_AFTER_MINUTES } from "./live.ts";
import { isInside, isSafeCall } from "./policy.ts";
import { quietly } from "./quietly.ts";
import type { Counter } from "./shift.ts";
import { applyTasks, openTasks } from "./tasks.ts";
import type { AgentEvent, Approval, Choice, EventKind, Reply, RoleText, Session, Settings, Snapshot, Task, Written } from "./types.ts";

export const WHIP_PREFIX = "Whipster:";
const OWN_TOOLS = /^mcp__whipster__[a-z_]+$/u;
const NONE: Reply = { type: "none" };
const NATIVE_ONLY: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"]);
/** Events that come without any work of the agent, so they do not end a wait for the limit. */
const PASSIVE: ReadonlySet<EventKind> = new Set(["start", "notification"]);
const FORGET_AFTER_MS = 12 * 60 * 60 * 1000;
const FORGET_WITH_TASK_AFTER_MS = 2 * FORGET_AFTER_MS;
const INACTIVE_AFTER_MS = 2 * 60 * 60 * 1000;
const DETAIL_LIMIT = 2000;
const MINUTE_MS = 60_000;
/** How often `refresh` has to be called. */
export const REFRESH_EVERY_MS = 30_000;
const SLEEP_GAP_MS = 4 * REFRESH_EVERY_MS;
/** One check may come before the computer falls asleep and one after it wakes up but before it says so. */
const CHECKS_WITHOUT_RESUME = 2;
const OVERDUE_AFTER_MS = REMIND_AFTER_MINUTES * MINUTE_MS;
const TOO_FAST_FOR_WORK_MS = 60_000;
const LOCAL_LINE = /whipster:local:[ \t]*(\S[^\r\n]*)/iu;
const FENCED_CODE = /```[\s\S]*?```/gu;
const INLINE_CODE = /`[^`\n]*`/gu;
const URL = /\b(?:https?:\/\/|www\.)[^\s)]+/giu;
const NOT_A_QUESTION = /\s\?\?=?(?=\s+\S)|(?<=\w)\?\?=?(?=[\w"'([{])|\?\.?[\w=&%/][\w./=&%~:+#-]*/gu;
const LIST_ITEM = /^(?:[-*+•]\s+|\d{1,3}[.)]\s+)/u;
const BLOCKQUOTE = /^>\s?/u;
const QUOTED = /^(?:["“„«「『]|').+(?:["”»」』]|')$/u;
const NOBODY_TO_ASK = "Whipster runs without a window, so nobody can approve this here. The user has not refused it. Only calls its rules allow run.";

interface Pending {
  readonly approval: Approval;
  readonly resolve: (reply: Reply) => void;
}

interface Opening {
  readonly folder: string;
  readonly isSettled: boolean;
}

interface Silence {
  readonly since: number;
  readonly quiet: number;
  readonly size: number | undefined;
  /** The silence up to now that was spent waiting for the usage limit, so it does not count towards a reminder. */
  readonly limited: number;
}

interface Sleep {
  readonly from: number;
  readonly to: number;
}

export interface SupervisorOptions {
  readonly settings: () => Settings;
  readonly onChange: () => void;
  readonly onCount: (counter: Counter, amount: number) => void;
  readonly now: () => number;
  readonly waitMs: number;
  readonly screen?: (session: Session) => Promise<string | null>;
  readonly keepLocal?: (session: Session, reason: string) => void;
  readonly handOver?: (session: Session, lastMessage: string, waitsForUser: boolean) => string | null;
  readonly isAlive?: (id: string) => boolean;
  readonly hasTask?: (id: string) => boolean;
  readonly onForget?: (id: string) => void;
  /** No panel to answer in: whatever the rules do not allow is denied at once. */
  readonly headless?: boolean;
}

interface Question {
  readonly toolName: string;
  readonly detail: string;
  readonly handover: boolean;
  readonly remembers: boolean;
  readonly role?: RoleText;
}

function textsOf(value: unknown): readonly string[] {
  if (typeof value === "string") {
    return [value];
  }
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(textsOf) : [];
}

export function localReason(input: unknown): string | null {
  const found = textsOf(input)
    .map((text) => LOCAL_LINE.exec(text)?.[1]?.trim() ?? "")
    .find((reason) => reason !== "");
  return found ?? null;
}

export function keyOf(event: Pick<AgentEvent, "source" | "sessionId">): string {
  return `${event.source}:${event.sessionId}`;
}

function detailOf(event: AgentEvent): string {
  const command = asString(event.toolInput.command);
  const text = command === "" ? JSON.stringify(event.toolInput, null, 1) : command;
  return text.length > DETAIL_LIMIT ? `${text.slice(0, DETAIL_LIMIT)}\n[+${text.length - DETAIL_LIMIT}]` : text;
}

function proseOf(text: string): string {
  return text.replace(/\r\n/gu, "\n").replace(FENCED_CODE, "\n").replace(INLINE_CODE, " ");
}

function hasQuestion(paragraph: string): boolean {
  const plain = paragraph.replace(URL, " ").replace(NOT_A_QUESTION, " ");
  return plain.includes("?");
}

function isAside(paragraph: string): boolean {
  const lines = paragraph.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const listed = lines.length > 0 && lines.every((line) => LIST_ITEM.test(line));
  const quoted = lines.length > 0 && lines.every((line) => BLOCKQUOTE.test(line));
  return listed || quoted || QUOTED.test(paragraph.replace(/\s+/gu, " ").trim());
}

function asks(message: string): boolean {
  const parts = proseOf(message)
    .split(/\n(?:[ \t]*\n)+/u)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const last = parts.at(-1);
  if (last === undefined) {
    return false;
  }
  if (hasQuestion(last)) {
    return true;
  }
  const before = parts.at(-2);
  return before !== undefined && isAside(last) && hasQuestion(before);
}

function waitsForUser(event: AgentEvent): boolean {
  return event.permissionMode === "plan" || asks(event.lastMessage);
}

/** A transcript of the same size has no new content, whatever its time says. */
function seenAt({ lastSeen }: Session, knownSize: number | undefined, written: Written | undefined): number {
  return written === undefined || written.size === knownSize ? lastSeen : Math.max(lastSeen, written.at);
}

function asleepSince(sleeps: readonly Sleep[], start: number): number {
  return sleeps.reduce((sum, { from, to }) => sum + Math.max(0, to - Math.max(from, start)), 0);
}

function doneCount(tasks: readonly Task[]): number {
  return tasks.filter((task) => task.status === "done").length;
}

function whipReason(session: Session): string {
  const open = openTasks(session.tasks);
  const list = open.slice(0, 5).map((task) => `- ${task.text}`);
  const opening = open.length === 0 ? "the user wants you to keep going." : `${open.length} planned step(s) still open:`;
  return [
    `${WHIP_PREFIX} ${opening}`,
    ...list,
    "Continue within the user's original request. If you are blocked or need a decision, say so and stop.",
  ].join("\n");
}

export class Supervisor {
  private readonly sessions = new Map<string, Session>();
  private readonly openings = new Map<string, Opening>();
  private readonly pending = new Map<string, Pending>();
  private readonly options: SupervisorOptions;
  private sequence = 0;
  private cracks = 0;
  private whipped: string | null = null;
  private checkedAt: number | null = null;
  private readonly silences = new Map<string, Silence>();
  private readonly sleeps: Sleep[] = [];
  private suspended: { readonly at: number; readonly checks: number } | null = null;

  constructor(options: SupervisorOptions) {
    this.options = options;
  }

  snapshot(): Snapshot {
    return {
      sessions: [...this.sessions.values()].toSorted((a, b) => b.lastSeen - a.lastSeen),
      approvals: [...this.pending.values()].map((item) => item.approval),
      cracks: this.cracks,
      whipped: this.whipped,
    };
  }

  inScope(session: Pick<Session, "cwd">): boolean {
    const { folders } = this.options.settings();
    return folders.length === 0 || folders.some((folder) => isInside(session.cwd, folder));
  }

  async handle(event: AgentEvent, signal?: AbortSignal): Promise<Reply> {
    const key = keyOf(event);
    if (event.kind === "end") {
      this.forget(key);
      return NONE;
    }
    const session = this.touch(key, event);
    switch (event.kind) {
      case "prompt":
        this.save({
          ...session,
          state: "working",
          whips: event.fromWhipster ? session.whips : 0,
          ...(event.fromWhipster ? {} : { whippedAt: null }),
        });
        return NONE;
      case "tasks":
        if (!event.fromSubagent) {
          const tasks = applyTasks(session.tasks, event.toolName, event.toolInput, event.toolResponse);
          const delivered = doneCount(tasks) - doneCount(session.tasks);
          if (session.whips > 0 && delivered > 0) {
            this.count("delivered", delivered);
          }
          this.save({ ...session, state: "working", tasks, whippedAt: null });
        } else {
          this.save(session);
        }
        return NONE;
      case "notification":
        this.save({ ...session, state: "waiting" });
        return NONE;
      case "error":
      case "limit":
        this.save({ ...session, state: "waiting", failure: event.kind, limit: event.kind === "limit" ? waitFrom(session.lastSeen) : undefined, armed: false });
        return NONE;
      case "permission":
        return this.permission(this.seen(session, event), event, signal);
      case "spawn":
        return this.spawn(this.seen(session, event), event);
      case "stop":
        return this.stop(session, event);
      default:
        this.save(session);
        return NONE;
    }
  }

  opening(id: string): Opening | undefined {
    return this.openings.get(id);
  }

  restore(session: Session, opening: Opening): void {
    this.openings.set(session.id, opening);
    this.sessions.set(session.id, session);
  }

  /** Forgets the folders of a session that another process runs now, so that they come from its own report. */
  reopen(id: string): void {
    this.openings.delete(id);
    const session = this.sessions.get(id);
    if (session !== undefined) {
      this.sessions.set(id, { ...session, cwd: "" });
    }
  }

  openingOf(id: string, reported: string, isVerified: (first: string, reported: string) => boolean): string {
    const opening = this.openings.get(id);
    if (opening === undefined || opening.isSettled || !isVerified(opening.folder, reported)) {
      return opening?.folder ?? "";
    }
    this.openings.set(id, { folder: reported, isSettled: true });
    return reported;
  }

  forget(id: string): void {
    this.openings.delete(id);
    this.silences.delete(id);
    if (this.sessions.delete(id)) {
      this.changed();
    }
  }

  decide(id: string, choice: Choice): void {
    const item = this.pending.get(id);
    if (item === undefined) {
      return;
    }
    if (choice === "pass") {
      item.resolve(NONE);
    } else {
      item.resolve(choice === "allow" ? { type: "allow" } : { type: "deny", message: "Denied by the user in Whipster." });
      this.count(choice === "allow" ? "allowed" : "denied", 1);
    }
  }

  async confirm(session: Session, question: Omit<Question, "handover">, waitMs: number, signal?: AbortSignal): Promise<Answer | "nobody" | "withdrawn"> {
    if (this.options.headless === true) {
      return "nobody";
    }
    const reply = await this.ask(session, { ...question, handover: true }, waitMs, signal);
    const current = this.sessions.get(session.id);
    if (current !== undefined && (reply.type !== "none" || current.limit === undefined)) {
      this.save({ ...current, state: "working" });
    }
    if (reply.type === "allow" || reply.type === "deny") {
      return reply.type;
    }
    return signal?.aborted === true ? "withdrawn" : "expired";
  }

  whip(id: string): boolean {
    const session = this.sessions.get(id);
    if (session === undefined || !this.canWhip(session)) {
      return false;
    }
    if (!session.armed) {
      this.crack(id);
    }
    this.save({ ...session, armed: !session.armed });
    return true;
  }

  notice(session: Session): Session {
    const known = this.sessions.get(session.id);
    const seen = { ...(known ?? session), lastSeen: this.options.now(), quietMinutes: 0, inactive: false, overdue: false };
    if (known !== undefined) {
      this.save(seen);
    }
    return seen;
  }

  /** Updates the sessions that wait for their limit and returns those that changed. */
  checkLimits(readings: Readings): readonly Session[] {
    const now = this.options.now();
    const changed = [...this.sessions.values()].flatMap((session) => {
      const limit = session.limit && updateWait(session.limit, readings[clientOf(session.source)], now);
      return limit === session.limit ? [] : [{ ...session, limit }];
    });
    changed.forEach((session) => this.sessions.set(session.id, session));
    if (changed.length > 0) {
      this.changed();
    }
    return changed;
  }

  /** Marks the sessions whose notice about a renewed limit is stored. */
  markTold(ids: ReadonlySet<string>): void {
    for (const session of this.sessions.values()) {
      if (session.limit !== undefined && ids.has(session.id)) {
        this.sessions.set(session.id, { ...session, limit: { ...session.limit, isTold: true } });
      }
    }
  }

  /** The computer goes to sleep. A repeated call changes nothing. */
  suspend(): void {
    this.suspended ??= { at: this.options.now(), checks: 0 };
  }

  /** The computer is awake again, so the time since `suspend` does not count as silence. Without `suspend` it does nothing. */
  resume(): void {
    if (this.suspended !== null) {
      this.sleeps.push({ from: this.suspended.at, to: this.options.now() });
      this.suspended = null;
    }
  }

  refresh(writtenAt: (path: string) => Written | undefined): void {
    const now = this.options.now();
    const last = this.checkedAt ?? now;
    const elapsed = now - last;
    this.checkedAt = now;
    const sleeps = this.takeSleeps(now);
    const slept = elapsed < 0 || elapsed - asleepSince(sleeps, last) > SLEEP_GAP_MS;
    const stale: string[] = [];
    let changed = false;
    for (const session of this.sessions.values()) {
      const known = this.silences.get(session.id);
      const watched = session.state !== "idle" && session.transcript !== "";
      const written = watched ? writtenAt(session.transcript) : undefined;
      const seen = seenAt(session, known?.size, written);
      const lastSeen = Math.min(seen, now);
      const alive = this.options.isAlive?.(session.id) ?? false;
      const isAsked = [...this.pending.values()].some(({ approval }) => approval.sessionId === session.id);
      const hasTask = this.options.hasTask?.(session.id) === true;
      const skipsSleep = session.state !== "idle" || hasTask;
      const isSame = known !== undefined && known.since === seen;
      const start = isSame ? last : lastSeen;
      const asleep = skipsSleep ? asleepSince(sleeps, start) : 0;
      const added = slept && skipsSleep ? 0 : Math.max(0, now - start - asleep);
      const quiet = (isSame ? known.quiet : 0) + added;
      const isLimited = session.limit?.isBack === false;
      const limited = isLimited ? quiet : isSame ? known.limited : 0;
      this.silences.set(session.id, { since: lastSeen, quiet, size: written?.size ?? known?.size, limited });
      if (quiet >= (hasTask ? FORGET_WITH_TASK_AFTER_MS : FORGET_AFTER_MS) && !alive && !isAsked) {
        stale.push(session.id);
        continue;
      }
      const minutes = Math.floor(quiet / MINUTE_MS);
      const quietMinutes = watched && session.state === "working" && minutes >= QUIET_AFTER_MINUTES ? minutes : 0;
      const isBusy = isAsked || hasTask || isLimited || (alive && session.state !== "idle");
      const inactive = quiet >= INACTIVE_AFTER_MS && !isBusy;
      const overdue = session.state === "waiting" && !isLimited && quiet - limited >= OVERDUE_AFTER_MS;
      const isMarked = inactive === (session.inactive ?? false) && overdue === (session.overdue ?? false);
      if (quietMinutes !== session.quietMinutes || !isMarked || lastSeen !== session.lastSeen) {
        this.sessions.set(session.id, { ...session, lastSeen, quietMinutes, inactive, overdue });
        changed = true;
      }
    }
    for (const id of stale) {
      this.forget(id);
      this.options.onForget?.(id);
    }
    if (changed) {
      this.changed();
    }
  }

  private changed(): void {
    quietly(this.options.onChange);
  }

  private count(counter: Counter, amount: number): void {
    quietly(() => this.options.onCount(counter, amount));
  }

  /** The sleeps since the last check. One without its resume lasts for a few checks only, so that a lost event does not stop the count. */
  private takeSleeps(now: number): readonly Sleep[] {
    const sleeps = this.sleeps.splice(0);
    if (this.suspended === null) {
      return sleeps;
    }
    const { at, checks } = this.suspended;
    this.suspended = checks + 1 < CHECKS_WITHOUT_RESUME ? { at, checks: checks + 1 } : null;
    return [...sleeps, { from: at, to: now }];
  }

  private crack(id: string): void {
    this.cracks += 1;
    this.whipped = id;
  }

  private canWhip(session: Session): boolean {
    return this.options.settings().sources[session.source].whip && this.inScope(session);
  }

  private touch(key: string, event: AgentEvent): Session {
    const known = this.sessions.get(key);
    if (event.cwd !== "" && !this.openings.has(key)) {
      this.openings.set(key, { folder: event.cwd, isSettled: false });
    }
    const base: Session = known ?? {
      id: key,
      source: event.source,
      cwd: event.cwd,
      state: "idle",
      tasks: [],
      whips: 0,
      armed: false,
      lastSeen: 0,
      transcript: "",
      quietMinutes: 0,
    };
    const isStillLimited = base.limit !== undefined && (event.fromSubagent || PASSIVE.has(event.kind));
    return {
      ...base,
      cwd: event.cwd || base.cwd,
      transcript: event.transcript || base.transcript,
      lastSeen: this.options.now(),
      quietMinutes: 0,
      inactive: false,
      overdue: false,
      failure: isStillLimited ? base.failure : undefined,
      limit: isStillLimited ? base.limit : undefined,
    };
  }

  private save(session: Session): void {
    this.sessions.set(session.id, session.failure !== undefined && session.state !== "waiting" ? { ...session, failure: undefined, limit: undefined } : session);
    this.changed();
  }

  private async permission(session: Session, event: AgentEvent, signal?: AbortSignal): Promise<Reply> {
    const settings = this.options.settings();
    const enabled = settings.sources[event.source].approve && this.inScope(session);
    if (!enabled || NATIVE_ONLY.has(event.toolName)) {
      this.save({ ...session, state: "waiting" });
      return NONE;
    }
    const own = OWN_TOOLS.test(event.toolName);
    if (own || isSafeCall(event.toolName, event.toolInput, session.cwd, settings.rules)) {
      this.count("auto", 1);
      this.save({ ...session, state: "working" });
      return { type: "allow" };
    }
    return this.ask(session, { toolName: event.toolName, detail: detailOf(event), handover: false, remembers: false }, this.options.waitMs, signal);
  }

  private async ask(session: Session, question: Question, waitMs: number, signal?: AbortSignal): Promise<Reply> {
    const isGuest = question.handover && !this.sessions.has(session.id);
    const mark = (state: Session["state"]) => (isGuest ? this.changed() : this.save({ ...session, state }));
    if (this.options.headless === true) {
      this.count("denied", 1);
      mark("working");
      return { type: "deny", message: NOBODY_TO_ASK };
    }
    this.sequence += 1;
    const id = String(this.sequence);
    const approval: Approval = {
      id,
      sessionId: session.id,
      source: session.source,
      cwd: session.cwd,
      ...question,
    };
    const { promise, resolve } = Promise.withResolvers<Reply>();
    const giveUp = () => resolve(NONE);
    const timer = setTimeout(giveUp, waitMs);
    signal?.addEventListener("abort", giveUp, { once: true });
    if (signal?.aborted === true) {
      giveUp();
    }
    this.pending.set(id, { approval, resolve });
    mark("waiting");
    const reply = await promise;
    clearTimeout(timer);
    signal?.removeEventListener("abort", giveUp);
    this.pending.delete(id);
    const current = this.sessions.get(session.id);
    if (current !== undefined && reply.type !== "none") {
      this.save({ ...current, state: "working" });
    } else {
      this.changed();
    }
    return reply;
  }

  private async spawn(session: Session, event: AgentEvent): Promise<Reply> {
    this.save({ ...session, state: "working" });
    const kind = asString(event.toolInput.subagent_type) || asString(event.toolInput.agent_type);
    const isOwn = event.fromSubagent || this.options.settings().ownAgents.includes(kind);
    const reason = isOwn ? null : ((await this.options.screen?.(session)) ?? null);
    if (reason === null) {
      return NONE;
    }
    const local = localReason(event.toolInput);
    if (local === null) {
      return { type: "block", reason: `${WHIP_PREFIX} ${reason}` };
    }
    this.options.keepLocal?.(session, local);
    return NONE;
  }

  private stop(session: Session, event: AgentEvent): Reply {
    if (event.fromSubagent) {
      this.save(session);
      return NONE;
    }
    if (!this.shouldWhip(session, event)) {
      const next = this.options.handOver?.(session, event.lastMessage, waitsForUser(event)) ?? null;
      this.save({ ...session, state: next === null ? "idle" : "working", armed: false });
      return next === null ? NONE : { type: "continue", reason: next };
    }
    if (!session.armed) {
      this.crack(session.id);
    }
    this.count("whips", 1);
    this.save({ ...session, state: "working", armed: false, whips: session.whips + 1, whippedAt: this.options.now() });
    return { type: "continue", reason: whipReason(session) };
  }

  private seen(session: Session, event: AgentEvent): Session {
    return event.fromSubagent ? session : { ...session, whippedAt: null };
  }

  private shouldWhip(session: Session, event: AgentEvent): boolean {
    const { whipMode, maxWhips } = this.options.settings();
    if (!this.canWhip(session) || session.whips >= maxWhips) {
      return false;
    }
    if (session.armed) {
      return true;
    }
    if (this.options.now() - (session.whippedAt ?? -Infinity) < TOO_FAST_FOR_WORK_MS) {
      return false;
    }
    return whipMode === "auto" && !waitsForUser(event) && event.backgroundTasks === 0 && openTasks(session.tasks).length > 0;
  }
}

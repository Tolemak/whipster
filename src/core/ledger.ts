import { amount, FAILURES, oneOf, STOP_REASONS, VERDICTS, type Failure, type StopReason, type Verdict } from "./history.ts";
import { DIFFICULTIES, type Difficulty } from "./flow.ts";
import { asArray, asObject, asString, type JsonObject } from "./json.ts";
import { SOURCES, type Client, type Source } from "./types.ts";

export const TASK_STATES = ["queued", "working", "done", "failed"] as const;
export type TaskState = (typeof TASK_STATES)[number];

const OUTCOMES = ["accepted", "rework", "rejected", "abandoned"] as const;
const STRENGTH = { abandoned: 0, accepted: 1, rework: 2, rejected: 3 } as const;
const CAUSES = ["none", "input", "card", "agent", "environment"] as const;

interface Rating {
  readonly outcome: (typeof OUTCOMES)[number];
  readonly cause?: (typeof CAUSES)[number];
  readonly note?: string;
}

export function parseRating(value: unknown): Rating | null {
  const raw = asObject(value);
  const outcome = oneOf(OUTCOMES, raw.outcome);
  const cause = raw.cause === undefined ? undefined : oneOf(CAUSES, raw.cause);
  if (outcome === null || cause === null || (raw.note !== undefined && typeof raw.note !== "string")) {
    return null;
  }
  return { outcome, ...(cause === undefined ? {} : { cause }), ...(raw.note === undefined ? {} : { note: raw.note }) };
}

export interface CheckFailure {
  readonly step: string;
  readonly code: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly output: string;
  readonly byCommand?: boolean;
}

export const CHECK_OUTPUT_LIMIT = 3000;
const STEP_LIMIT = 300;

export const endOf = (text: string, limit = CHECK_OUTPUT_LIMIT): string => {
  const clean = text.trim();
  return clean.length <= limit ? clean : `[…]\n${clean.slice(-limit)}`;
};

export function parseCheckFailure(value: unknown, hide: (text: string) => string = (text) => text): CheckFailure | undefined {
  const raw = asObject(value);
  const step = hide(asString(raw.step)).trim().slice(0, STEP_LIMIT);
  const code = typeof raw.code === "number" && Number.isSafeInteger(raw.code) ? raw.code : null;
  const signal = asString(raw.signal).slice(0, 20) || null;
  const output = endOf(hide(asString(raw.output)));
  const timedOut = raw.timedOut === true;
  if (step === "" && code === null && signal === null && output === "" && !timedOut) {
    return undefined;
  }
  return { step, code, signal, timedOut, output, ...(raw.byCommand === true ? { byCommand: true } : {}) };
}

function exitOf({ code, signal, timedOut }: CheckFailure): string {
  if (timedOut) {
    return "ran out of time";
  }
  if (signal !== null) {
    return `ended by signal ${signal}`;
  }
  return code === null ? "did not start" : `exit code ${code}`;
}

export function describeCheck(failure: CheckFailure): string {
  const { step, output, byCommand } = failure;
  const where = byCommand === true
    ? `Your command did not report which step of the check failed. The command itself: ${exitOf(failure)}`
    : `Failed step: ${step || "(unknown)"}\nResult: ${exitOf(failure)}`;
  const title = byCommand === true ? "End of its error output:" : "End of the output:";
  return `${where}\n${title}\n${output || "(no output)"}`;
}

/** When the run of a task was cut off because Whipster was closing, and the tokens of that run. */
export interface Stopped {
  readonly at: number;
  readonly tokens: number | null;
}

function parseStopped(value: unknown): Stopped | undefined {
  const { at, tokens } = asObject(value);
  const time = amount(at);
  return time === null ? undefined : { at: time, tokens: amount(tokens) };
}

export interface RouterTask {
  readonly judge?: { readonly client: Client; readonly startedAt: number };
  readonly project?: string;
  readonly id: string;
  readonly from: string;
  readonly fromSource: Source;
  readonly to: string;
  readonly toSource: Source;
  readonly wanted: Source | null;
  /** The agents that the approval named. Only they may take the task once it waits for a limit reset or was open over a restart. */
  readonly approved?: readonly Source[];
  readonly flow: string;
  readonly pool: string;
  readonly kind: string;
  readonly role: string;
  readonly roleHash?: string | undefined;
  readonly rating: Rating | null;
  readonly title?: string;
  readonly text: string;
  readonly brief: string;
  readonly check: string;
  /** The command that gets a new worktree ready before the agent starts. Only with a check. */
  readonly prepare?: string;
  readonly output: string;
  readonly share: readonly string[];
  /** The full SHA that a reading task works on instead of the live folder. */
  readonly commit?: string;
  readonly notes: string;
  readonly difficulty: Difficulty | null;
  readonly state: TaskState;
  readonly failure: Failure | null;
  readonly stopReason: StopReason | null;
  readonly result: string;
  readonly earlier: string;
  readonly failed: readonly Source[];
  readonly place: string;
  /** The new worktree while its prepare command runs. Apart from `place`, so it is never taken for a change or for work to continue. */
  readonly preparing?: string | undefined;
  /** Set while `place` holds the work of a stopped run, which the next run continues there. */
  readonly unfinished?: boolean | undefined;
  /** Set only in the state of a closed Whipster: no agent works on the open task any more, so the next start may go on with it. */
  readonly stopped?: Stopped | undefined;
  /** Set instead of `stopped` when the task must not go on. Apart from it, because a version that knows only `stopped` would resume the task. */
  readonly cutOff?: Stopped | undefined;
  /** Set once the task returned to the queue after its run was interrupted. This happens only once. */
  readonly resumed?: boolean;
  /** Set once the task was read from the saved queue. */
  readonly restored?: boolean;
  readonly decision: Verdict | "wait" | null;
  readonly override?: string;
  /** The Git tree of the content that passed the check. Tasks from older versions have none. */
  readonly seal?: string | undefined;
  /** An accept was refused, because the files are no longer the ones that passed the check. */
  readonly isStale?: boolean | undefined;
  readonly checkFailure?: CheckFailure | undefined;
  readonly rounds: number;
  readonly tokens: number | null;
  readonly returned: boolean;
  readonly hops: number;
  readonly parentId: string | null;
  readonly rootId: string;
  readonly delegate: boolean;
  readonly children: number;
  readonly background: boolean;
  readonly cwd: string;
  readonly workdir?: string;
  readonly scope?: string;
  readonly fromFolder?: string;
  readonly waitSince?: number | undefined;
  readonly waitUntil?: number | undefined;
  /** When the task was saved for later. It stays set after the start, and `sentAt` is then the time of the start. */
  readonly savedAt?: number;
  /** Where the folder of a task saved for later really was when it was saved or approved. It starts only there. */
  readonly realCwd?: string;
  readonly sentAt: number;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
}

export const TITLE_LIMIT = 80;
/** The most characters of a task and of the notes that send a change back. The schema in bridge/whipster-mcp.mjs repeats it. */
export const TEXT_LIMIT = 6000;
export const OVERRIDE_LIMIT = 2000;
const RESULT_LIMIT = 8000;
const HEAD = 3500;
const MARK_ROOM = 60;
const MAX_KEPT = 30;
const UNREAD_FOR_MS = 7 * 24 * 60 * 60 * 1000;

export const isOpen = ({ state }: Pick<RouterTask, "state">): boolean => state === "queued" || state === "working";

export function decidedOutcome({ decision, rounds }: Pick<RouterTask, "decision" | "rounds">): Rating["outcome"] | null {
  if (decision === "reject") {
    return "rejected";
  }
  if (rounds > 0) {
    return "rework";
  }
  return decision === "accept" ? "accepted" : null;
}

export function ratedByDecision(task: RouterTask): RouterTask {
  const outcome = decidedOutcome(task);
  if (outcome === null || (task.rating !== null && STRENGTH[task.rating.outcome] >= STRENGTH[outcome])) {
    return task;
  }
  return { ...task, rating: { outcome } };
}

export const canOverride = ({ failure, stopReason, isStale }: Pick<RouterTask, "failure" | "stopReason" | "isStale">): boolean =>
  failure === null
    ? isStale === true
    : stopReason !== "no-report" && (failure === "check" || failure === "check-not-run" || failure === "check-timeout");

export function shorten(text: string, limit = RESULT_LIMIT): string {
  const clean = text.trim();
  if (clean.length <= limit) {
    return clean;
  }
  const head = Math.min(HEAD, Math.floor(limit / 2));
  const tail = limit - head - MARK_ROOM;
  return `${clean.slice(0, head)}\n\n[… ${clean.length - head - tail} characters left out …]\n\n${clean.slice(-tail)}`;
}

export function trimmed(tasks: readonly RouterTask[], now: number): readonly RouterTask[] {
  const roots = new Set(tasks.filter((task) => isOpen(task) || task.decision === "wait").map(({ rootId }) => rootId));
  const isUnread = ({ returned, endedAt }: RouterTask) => !returned && (endedAt ?? now) > now - UNREAD_FOR_MS;
  const unread = new Set(tasks.filter(isUnread).map(({ id }) => id));
  const isWanted = (task: RouterTask) => roots.has(task.id) || unread.has(task.rootId) || task.decision === "wait" || isUnread(task);
  const latest = new Set(tasks.filter((task) => !isOpen(task) && !isWanted(task)).slice(-MAX_KEPT));
  return tasks.filter((task) => isOpen(task) || isWanted(task) || latest.has(task));
}

const OPTIONAL_TEXTS = ["roleHash", "title", "commit", "override", "seal", "workdir", "scope", "fromFolder", "realCwd", "prepare", "preparing"] as const;
const OPTIONAL_MARKS = ["unfinished", "resumed", "restored", "isStale"] as const;

function parseTexts(raw: JsonObject): Partial<Record<(typeof OPTIONAL_TEXTS)[number], string>> {
  return Object.fromEntries(OPTIONAL_TEXTS.map((name) => [name, asString(raw[name])]).filter(([, text]) => text !== ""));
}

function parseMarks(raw: JsonObject): Partial<Record<(typeof OPTIONAL_MARKS)[number], true>> {
  return Object.fromEntries(OPTIONAL_MARKS.filter((name) => raw[name] === true).map((name) => [name, true]));
}

function parseTimes(raw: JsonObject): Pick<RouterTask, "stopped" | "cutOff" | "waitSince" | "waitUntil" | "savedAt"> {
  const [stopped, cutOff, savedAt] = [parseStopped(raw.stopped), parseStopped(raw.cutOff), amount(raw.savedAt)];
  return {
    ...(stopped === undefined ? {} : { stopped }),
    ...(cutOff === undefined ? {} : { cutOff }),
    ...(savedAt === null ? {} : { savedAt }),
    waitSince: amount(raw.waitSince) ?? undefined,
    waitUntil: amount(raw.waitUntil) ?? undefined,
  };
}

function parseTask(value: unknown): RouterTask | null {
  const raw = asObject(value);
  const [fromSource, toSource, state] = [oneOf(SOURCES, raw.fromSource), oneOf(SOURCES, raw.toSource), oneOf(TASK_STATES, raw.state)];
  const id = asString(raw.id);
  const checkFailure = parseCheckFailure(raw.checkFailure);
  if (id === "" || fromSource === null || toSource === null || state === null) {
    return null;
  }
  return {
    ...parseTexts(raw),
    ...parseMarks(raw),
    ...parseTimes(raw),
    id,
    from: asString(raw.from),
    fromSource,
    to: asString(raw.to),
    toSource,
    wanted: oneOf(SOURCES, raw.wanted),
    ...(raw.approved === undefined ? {} : { approved: SOURCES.filter((source) => asArray(raw.approved).includes(source)) }),
    flow: asString(raw.flow),
    pool: asString(raw.pool),
    kind: asString(raw.kind),
    role: asString(raw.role),
    rating: parseRating(raw.rating),
    text: asString(raw.text),
    brief: asString(raw.brief),
    check: asString(raw.check),
    output: asString(raw.output),
    share: asArray(raw.share).map(asString).filter((path) => path !== ""),
    notes: asString(raw.notes),
    difficulty: oneOf(DIFFICULTIES, raw.difficulty),
    state,
    failure: oneOf(FAILURES, raw.failure),
    stopReason: oneOf(STOP_REASONS, raw.stopReason),
    result: asString(raw.result),
    earlier: asString(raw.earlier),
    failed: SOURCES.filter((source) => asArray(raw.failed).includes(source)),
    place: asString(raw.place),
    decision: oneOf([...VERDICTS, "wait"], raw.decision),
    ...(checkFailure === undefined ? {} : { checkFailure }),
    rounds: amount(raw.rounds) ?? 0,
    tokens: amount(raw.tokens),
    returned: raw.returned === true,
    hops: amount(raw.hops) ?? 1,
    parentId: asString(raw.parentId) || null,
    rootId: asString(raw.rootId) || id,
    delegate: raw.delegate === true,
    children: amount(raw.children) ?? 0,
    background: raw.background === true,
    cwd: asString(raw.cwd),
    sentAt: amount(raw.sentAt) ?? 0,
    startedAt: amount(raw.startedAt),
    endedAt: amount(raw.endedAt),
  };
}

export function parseTasks(value: unknown): readonly RouterTask[] {
  return asArray(value)
    .map(parseTask)
    .filter((task) => task !== null);
}

import { asArray, asObject, asString } from "./json.ts";
import { SOURCES, type Source } from "./types.ts";

export const FAILURES = ["agent", "check", "check-not-run", "check-timeout", "no-report", "limit", "timeout", "setup", "user", "closed", "restart", "nobody"] as const;
export type Failure = (typeof FAILURES)[number];

export const STOP_REASONS = ["max-turns", "permission", "limit", "timeout", "no-report"] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const ANSWERS = ["allow", "deny", "expired"] as const;
export type Answer = (typeof ANSWERS)[number];

export const VERDICTS = ["accept", "redo", "reject"] as const;
export type Verdict = (typeof VERDICTS)[number];

interface Worked {
  readonly at: number;
  readonly source: Source;
  readonly pool: string;
}

export interface RunRecord extends Worked {
  readonly failure: Failure | null;
  readonly moved: boolean;
  readonly ms: number;
  readonly tokens: number | null;
}

export interface DecisionRecord extends Worked {
  readonly verdict: Verdict;
  readonly override?: string;
  readonly acceptedBy?: string;
}

export interface AnswerRecord {
  readonly at: number;
  readonly answer: Answer;
  readonly ms: number;
}

export interface KeptRecord {
  readonly at: number;
  readonly source: Source;
  readonly reason: string;
}

export interface History {
  readonly runs: readonly RunRecord[];
  readonly decisions: readonly DecisionRecord[];
  readonly answers: readonly AnswerRecord[];
  readonly kept: readonly KeptRecord[];
}

export interface Score {
  readonly name: string;
  readonly runs: number;
  readonly done: number;
  readonly moved: number;
  readonly accepted: number;
  readonly decided: number;
  readonly ms: number;
  readonly tokens: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const KEPT_DAYS = 31;
const HEAD_START = 2;
const OWN_FAULT: ReadonlySet<Failure | null> = new Set([null, "agent", "check", "check-timeout", "no-report", "timeout"]);

export function oneOf<T extends string>(all: readonly T[], value: unknown): T | null {
  return all.find((item) => item === value) ?? null;
}

export function amount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function recent({ runs, decisions, answers, kept }: History, now: number, days = KEPT_DAYS): History {
  const isRecent = ({ at }: { readonly at: number }) => at >= now - days * DAY_MS;
  return { runs: runs.filter(isRecent), decisions: decisions.filter(isRecent), answers: answers.filter(isRecent), kept: kept.filter(isRecent) };
}

function parseWorked(value: unknown): Worked | null {
  const { at, source, pool } = asObject(value);
  const [time, known] = [amount(at), oneOf(SOURCES, source)];
  return time === null || known === null ? null : { at: time, source: known, pool: asString(pool) };
}

function parseRun(value: unknown): readonly RunRecord[] {
  const { failure, moved, ms, tokens } = asObject(value);
  const [worked, took] = [parseWorked(value), amount(ms)];
  return worked === null || took === null
    ? []
    : [{ ...worked, failure: oneOf(FAILURES, failure), moved: moved === true, ms: took, tokens: amount(tokens) }];
}

function parseDecision(value: unknown): readonly DecisionRecord[] {
  const raw = asObject(value);
  const [worked, verdict, override, acceptedBy] = [parseWorked(value), oneOf(VERDICTS, raw.verdict), asString(raw.override), asString(raw.acceptedBy)];
  return worked === null || verdict === null
    ? []
    : [{ ...worked, verdict, ...(override === "" ? {} : { override }), ...(acceptedBy === "" ? {} : { acceptedBy }) }];
}

function parseAnswer(value: unknown): readonly AnswerRecord[] {
  const raw = asObject(value);
  const [at, ms, answer] = [amount(raw.at), amount(raw.ms), oneOf(ANSWERS, raw.answer)];
  return at === null || ms === null || answer === null ? [] : [{ at, ms, answer }];
}

function parseKept(value: unknown): readonly KeptRecord[] {
  const raw = asObject(value);
  const [at, source, reason] = [amount(raw.at), oneOf(SOURCES, raw.source), asString(raw.reason).trim()];
  return at === null || source === null || reason === "" ? [] : [{ at, source, reason }];
}

export function parseHistory(value: unknown, now: number): History {
  const { runs, decisions, answers, kept } = asObject(value);
  return recent(
    {
      runs: asArray(runs).flatMap(parseRun),
      decisions: asArray(decisions).flatMap(parseDecision),
      answers: asArray(answers).flatMap(parseAnswer),
      kept: asArray(kept).flatMap(parseKept),
    },
    now,
  );
}

export function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 0 ? ((sorted[middle - 1] ?? 0) + upper) / 2 : upper;
}

export function scores({ runs, decisions }: History, by: "source" | "pool"): readonly Score[] {
  return Array.from(new Set(runs.map((run) => run[by])), (name) => {
    const own = runs.filter((run) => run[by] === name);
    const judged = decisions.filter((decision) => decision[by] === name);
    const counted = own.map(({ tokens }) => tokens).filter((tokens) => tokens !== null);
    return {
      name,
      runs: own.length,
      done: own.filter(({ failure }) => failure === null).length,
      moved: own.filter(({ moved }) => moved).length,
      accepted: judged.filter(({ verdict }) => verdict === "accept").length,
      decided: judged.length,
      ms: median(own.map(({ ms }) => ms)),
      tokens: counted.length === 0 ? null : median(counted),
    };
  }).toSorted((a, b) => b.runs - a.runs);
}

export function trustIn({ runs, decisions }: History, pool: string, source: Source): number {
  const isOwn = (item: Worked) => item.pool === pool && item.source === source;
  const own = runs.filter((run) => isOwn(run) && OWN_FAULT.has(run.failure));
  const good = own.filter(({ failure }) => failure === null).length;
  const bad = decisions.filter((decision) => isOwn(decision) && decision.verdict !== "accept").length;
  return (Math.max(0, good - bad) + HEAD_START) / (own.length + HEAD_START);
}

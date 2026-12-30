import type { Expiry } from "./flow.ts";
import { parseTasks, type RouterTask } from "./ledger.ts";
import type { RoleText } from "./types.ts";

export const SAVED_LIMIT = 50;
export const OLD_AFTER_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Why a saved task cannot start at all now, not even by hand. */
const STUCK = ["router-off", "pool", "folder", "role", "nobody", "spent"] as const;
/** Why a saved task does not start by itself. The user can still start it. */
const PATIENT = ["consent", "off", "limit", "busy", "low", "unknown", "unsaved"] as const;

export type Block = (typeof STUCK)[number] | (typeof PATIENT)[number];

/** What the user reads before they allow work to be passed on. */
export interface Consent {
  readonly title: string;
  readonly detail: string;
  readonly role?: RoleText;
}

export type Hold =
  | { readonly kind: Exclude<Block, "consent"> }
  | { readonly kind: "consent"; readonly request: Consent }
  | { readonly kind: "early"; readonly at: number };

export interface SavedTask extends RouterTask {
  /** Null until the limits have been checked for the first time. */
  readonly hold: Hold | null;
}

export const isStuck = (kind: Hold["kind"] | null): boolean => (STUCK as readonly unknown[]).includes(kind);

export const isOld = ({ savedAt }: Pick<RouterTask, "savedAt">, now: number): boolean => savedAt !== undefined && now - savedAt > OLD_AFTER_DAYS * DAY_MS;

export function parseBacklog(value: unknown): readonly RouterTask[] {
  return parseTasks(value)
    .filter(({ state, background }) => state === "queued" && background)
    .map((task) => Object.assign({}, task, { savedAt: task.savedAt ?? task.sentAt }));
}

/** The hold of the agent that comes nearest to a start. An open window here means that another rule keeps its agent back. */
export function nearestHold(expiries: readonly Expiry[]): Hold {
  if (expiries.some(({ kind }) => kind === "open")) {
    return { kind: "limit" };
  }
  const times = expiries.flatMap((expiry) => (expiry.kind === "early" ? [expiry.at] : []));
  if (times.length > 0) {
    return { kind: "early", at: Math.min(...times) };
  }
  return { kind: expiries.some(({ kind }) => kind === "low") ? "low" : "unknown" };
}

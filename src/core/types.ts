import type { SavedTask } from "./backlog.ts";
import type { Routing } from "./flow.ts";
import type { History } from "./history.ts";
import type { RouterTask } from "./ledger.ts";
import type { Limits, LimitWait, Readings } from "./limits.ts";
import type { Shift } from "./shift.ts";

export const CLIENTS = ["claude", "codex", "grok", "opencode"] as const;
export type Client = (typeof CLIENTS)[number];

export const SOURCES = ["claude-desktop", "claude-cli", "claude-other", "codex", "grok", "opencode"] as const;
export type Source = (typeof SOURCES)[number];

export type EventKind = "start" | "prompt" | "permission" | "tasks" | "notification" | "stop" | "limit" | "error" | "end" | "spawn";

export interface AgentEvent {
  readonly source: Source;
  readonly sessionId: string;
  readonly cwd: string;
  readonly kind: EventKind;
  readonly toolName: string;
  readonly toolInput: Readonly<Record<string, unknown>>;
  readonly toolResponse: unknown;
  readonly fromWhipster: boolean;
  readonly fromSubagent: boolean;
  readonly lastMessage: string;
  readonly backgroundTasks: number;
  readonly permissionMode: string;
  readonly transcript: string;
  readonly pid: number;
}

export type TaskStatus = "open" | "active" | "done";

export interface Task {
  readonly id: string;
  readonly text: string;
  readonly status: TaskStatus;
}

export type SessionState = "working" | "waiting" | "idle";

export interface Session {
  readonly id: string;
  readonly source: Source;
  readonly cwd: string;
  readonly project?: string;
  readonly root?: string;
  readonly state: SessionState;
  readonly failure?: "limit" | "error" | undefined;
  readonly limit?: LimitWait | undefined;
  readonly tasks: readonly Task[];
  readonly whips: number;
  readonly whippedAt?: number | null;
  readonly armed: boolean;
  readonly lastSeen: number;
  readonly transcript: string;
  readonly quietMinutes: number;
  readonly inactive?: boolean;
  /** Has waited for the user long enough for a reminder. */
  readonly overdue?: boolean;
}

export interface RoleText {
  readonly name: string;
  readonly text: string;
}

export interface Approval {
  readonly id: string;
  readonly sessionId: string;
  readonly source: Source;
  readonly cwd: string;
  readonly toolName: string;
  readonly detail: string;
  readonly handover: boolean;
  readonly remembers: boolean;
  readonly role?: RoleText;
}

export type Choice = "allow" | "deny" | "pass";

export type Reply =
  | { readonly type: "none" }
  | { readonly type: "allow" }
  | { readonly type: "deny"; readonly message: string }
  | { readonly type: "block"; readonly reason: string }
  | { readonly type: "continue"; readonly reason: string };

export interface SourceSettings {
  readonly approve: boolean;
  readonly whip: boolean;
}

export interface Settings {
  readonly rolesDir?: string;
  readonly sources: Readonly<Record<Source, SourceSettings>>;
  readonly folders: readonly string[];
  readonly rules: readonly string[];
  readonly ownAgents: readonly string[];
  readonly checks: readonly string[];
  readonly askCommands: boolean;
  readonly whipMode: "auto" | "manual";
  readonly maxWhips: number;
  readonly turbo: boolean;
  readonly walking: boolean;
  readonly desktop: boolean;
  readonly sound: boolean;
  readonly startAtLogin: boolean;
  readonly hideAtLogin: boolean;
}

/** The size of a transcript and the time of its last change. */
export interface Written {
  readonly size: number;
  readonly at: number;
}

export interface Snapshot {
  readonly sessions: readonly Session[];
  readonly approvals: readonly Approval[];
  readonly cracks: number;
  readonly whipped: string | null;
}

export interface AppState extends Snapshot {
  readonly settings: Settings;
  readonly configProblem: string | null;
  readonly damagedTasks: string | null;
  readonly unreadTasks: string | null;
  readonly unsavedTasks: string | null;
  readonly shift: Shift;
  readonly connected: Readonly<Record<Client, boolean>>;
  readonly routerConnected: Readonly<Record<Client, boolean>>;
  readonly routing: Routing;
  readonly limits: Limits;
  readonly readings: Readings;
  readonly tasks: readonly RouterTask[];
  readonly backlog: readonly SavedTask[];
  readonly history: History;
}

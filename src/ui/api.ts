import type { Consent } from "../core/backlog.ts";
import type { Routing } from "../core/flow.ts";
import type { UsageReport } from "../core/usage.ts";
import type { AppState, Choice, Client, Settings } from "../core/types.ts";

export interface SeenChange {
  readonly round: number;
  readonly forUser: boolean;
}

export interface WhipsterApi {
  getState(): Promise<AppState>;
  onState(listener: (state: AppState) => void): () => void;
  decide(id: string, choice: Choice): Promise<void>;
  whip(sessionId: string): Promise<boolean>;
  showSession(sessionId: string): Promise<boolean>;
  saveSettings(settings: Settings): Promise<void>;
  setConnected(client: Client, connected: boolean): Promise<void>;
  setRouterConnected(client: Client, connected: boolean): Promise<void>;
  saveRouting(routing: Routing): Promise<void>;
  cancelTask(id: string): Promise<void>;
  startSaved(id: string, seen?: Consent): Promise<void>;
  removeSaved(id: string): Promise<void>;
  decideChange(id: string, verdict: "accept" | "redo" | "reject", notes?: string, seen?: SeenChange): Promise<void>;
  openConfig(): Promise<void>;
  refreshLimits(): Promise<void>;
  getUsage(): Promise<UsageReport>;
  openPanel(): Promise<void>;
  catchMouse(caught: boolean): Promise<void>;
}

declare global {
  interface Window {
    readonly whipster: WhipsterApi;
  }
}

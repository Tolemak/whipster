import type { Routing } from "../core/flow.ts";
import type { UsageReport } from "../core/usage.ts";
import type { AppState, Choice, Client, Settings } from "../core/types.ts";

export interface PetPose {
  readonly moving: boolean;
  readonly facing: "left" | "right";
}

export interface WhipsterApi {
  getState(): Promise<AppState>;
  onState(listener: (state: AppState) => void): () => void;
  onPose(listener: (pose: PetPose) => void): () => void;
  decide(id: string, choice: Choice): Promise<void>;
  whip(sessionId: string): Promise<boolean>;
  showSession(sessionId: string): Promise<boolean>;
  saveSettings(settings: Settings): Promise<void>;
  setConnected(client: Client, connected: boolean): Promise<void>;
  setRouterConnected(client: Client, connected: boolean): Promise<void>;
  saveRouting(routing: Routing): Promise<void>;
  cancelTask(id: string): Promise<void>;
  decideChange(id: string, verdict: "accept" | "redo" | "reject", notes?: string): Promise<void>;
  openConfig(): Promise<void>;
  refreshLimits(): Promise<void>;
  getUsage(): Promise<UsageReport>;
  openPanel(): Promise<void>;
}

declare global {
  interface Window {
    readonly whipster: WhipsterApi;
  }
}

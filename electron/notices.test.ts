import { expect, it } from "vitest";
import { parseRouting } from "../src/core/flow.ts";
import { normalize } from "../src/core/normalize.ts";
import { parseSettings } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import type { AppState } from "../src/core/types.ts";
import { MESSAGES } from "../src/i18n.ts";
import { notices } from "./notices.ts";

it("announces each wait once, including simultaneous waits and late idle leads", () => {
  const next = notices();
  const task = { id: "a", from: "s", state: "done", returned: false, decision: null };
  const session = { id: "s", source: "codex", state: "working", failure: "" };
  const state = { routing: parseRouting({}), tasks: [task], sessions: [session], approvals: [] } as unknown as AppState;
  expect(next({ ...state, tasks: [] }, "pl")).toEqual([]);
  expect(next(state, "pl")).toEqual([]);
  session.state = "idle";
  expect(next(state, "pl")).toHaveLength(1);
  session.state = "working";
  next(state, "pl");
  session.state = "idle";
  expect(next(state, "pl")).toEqual([]);
  session.state = "waiting";
  expect(next(state, "en")).toHaveLength(1);
  session.failure = "limit";
  expect(next(state, "pl")[0]?.body).toMatch(/limit/iu);
  session.failure = "error";
  expect(next(state, "en")[0]?.body).toMatch(/error/iu);
  session.failure = "waiting";
  const batch = { ...state, tasks: [{ ...task, decision: "wait" }], approvals: [{ id: "p", sessionId: "s" }] } as unknown as AppState;
  expect(next(batch, "pl")).toHaveLength(2);
  expect(next(batch, "en")).toEqual([]);
  expect(next({ ...batch, approvals: [] }, "en")).toEqual([]);
  const restart = notices();
  expect(restart(batch, "en")).toEqual([]);
  expect(restart(batch, "en")).toEqual([]);
});

it.each(["error", "limit"] as const)("announces one %s and one approval when the approval expires", (failure) => {
  const next = notices();
  const session = { id: "s", source: "codex", state: "working" };
  const state = { routing: parseRouting({}), tasks: [], sessions: [session], approvals: [] } as unknown as AppState;
  const failed = { ...state, sessions: [{ ...session, state: "waiting", failure }] } as unknown as AppState;
  const asked = { ...failed, approvals: [{ id: "p", sessionId: "s", source: "codex", toolName: "Bash" }] } as unknown as AppState;
  next(state, "en");
  expect([failed, asked, asked, failed, failed].map((step) => next(step, "en").map(({ body }) => body))).toEqual([
    [MESSAGES.en.alerts[failure]], ["Bash"], [], [], [],
  ]);
  next(state, "en");
  expect(next(failed, "en")).toHaveLength(1);
});

it("announces a failure that comes while an approval is open", () => {
  const next = notices();
  const session = { id: "s", source: "codex", state: "waiting" };
  const approvals = [{ id: "p", sessionId: "s", source: "codex", toolName: "Bash" }];
  const asked = { routing: parseRouting({}), tasks: [], sessions: [session], approvals } as unknown as AppState;
  const failed = { ...asked, sessions: [{ ...session, failure: "error" }] } as unknown as AppState;
  next(asked, "en");
  expect(next(failed, "en").map(({ body }) => body)).toEqual([MESSAGES.en.alerts.error]);
  expect(next({ ...failed, approvals: [] }, "en")).toEqual([]);
});

it("follows a session through a failure, a refresh, new work and a plain wait", async () => {
  const next = notices();
  const settings = parseSettings({});
  const supervisor = new Supervisor({ settings: () => settings, onChange: () => undefined, onCount: () => undefined, now: () => 1000, waitMs: 50 });
  const read = () => next({ ...supervisor.snapshot(), routing: parseRouting({}), tasks: [] } as unknown as AppState, "en").map(({ body }) => body);
  const fire = async (name: string, error = "") => {
    const event = normalize("claude", "claude-desktop", { hook_event_name: name, session_id: "s", cwd: "C:/work", error });
    if (event === null) {
      throw new Error("event not recognised");
    }
    await supervisor.handle(event);
    return read();
  };
  const { error, waiting } = MESSAGES.en.alerts;
  await fire("UserPromptSubmit");
  expect(await fire("StopFailure", "server_error")).toEqual([error]);
  supervisor.refresh(() => 0);
  expect(read()).toEqual([]);
  expect(await fire("UserPromptSubmit")).toEqual([]);
  expect(await fire("StopFailure", "server_error")).toEqual([error]);
  expect(await fire("Notification")).toEqual([waiting]);
  expect(await fire("Notification")).toEqual([]);
});

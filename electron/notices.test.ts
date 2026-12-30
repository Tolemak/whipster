import { describe, expect, it } from "vitest";
import { parseRouting } from "../src/core/flow.ts";
import { normalize } from "../src/core/normalize.ts";
import { parseSettings } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import type { AppState, Written } from "../src/core/types.ts";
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
  supervisor.refresh(() => undefined);
  expect(read()).toEqual([]);
  expect(await fire("UserPromptSubmit")).toEqual([]);
  expect(await fire("StopFailure", "server_error")).toEqual([error]);
  expect(await fire("Notification")).toEqual([waiting]);
  expect(await fire("Notification")).toEqual([]);
});

describe("silence and long waits", () => {
  const MINUTE = 60_000;
  const { silent, waiting, overdue, error, limit } = MESSAGES.en.alerts;

  function desk() {
    const settings = parseSettings({});
    const written = new Map<string, Written>();
    const seen: string[] = [];
    let now = 1000;
    let next = notices();
    const read = () => {
      const state = { ...supervisor.snapshot(), routing: parseRouting({}), tasks: [] } as unknown as AppState;
      seen.push(...next(state, "en").map(({ body }) => body));
    };
    const supervisor: Supervisor = new Supervisor({ settings: () => settings, onChange: read, onCount: () => undefined, now: () => now, waitMs: 50 });
    const skip = (minutes: number) => {
      now += minutes * MINUTE;
      supervisor.refresh((path) => written.get(path));
    };
    read();
    return {
      supervisor,
      skip,
      fire: async (name: string, id = "s", error = "") => {
        const event = normalize("claude", "claude-desktop", { hook_event_name: name, session_id: id, cwd: "C:/work", transcript_path: `/${id}`, error });
        if (event === null) {
          throw new Error("event not recognised");
        }
        await supervisor.handle(event);
      },
      pass: (minutes: number) => {
        for (let passed = 0; passed < minutes; passed += 1) {
          skip(1);
        }
      },
      write: (size = now) => written.set("/s", { size, at: now }),
      restart: () => {
        next = notices();
        read();
      },
      take: () => seen.splice(0),
    };
  }

  it("tells once about each period of silence", async () => {
    const { fire, pass, write, take } = desk();
    await fire("UserPromptSubmit");
    pass(9);
    expect(take()).toEqual([]);
    pass(1);
    expect(take()).toEqual([silent]);
    pass(60);
    expect(take()).toEqual([]);
    write();
    pass(9);
    expect(take()).toEqual([]);
    pass(1);
    expect(take()).toEqual([silent]);
    await fire("UserPromptSubmit");
    pass(10);
    expect(take()).toEqual([silent]);
  });

  it("does not take a long command that writes progress for silence", async () => {
    const { fire, pass, write, take } = desk();
    await fire("UserPromptSubmit");
    for (let round = 0; round < 10; round += 1) {
      pass(8);
      write();
    }
    expect(take()).toEqual([]);
  });

  it("reminds once about a session that waits, and again only after new activity", async () => {
    const { fire, pass, take } = desk();
    await fire("Notification");
    pass(14);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
    pass(60);
    expect(take()).toEqual([]);
    await fire("UserPromptSubmit");
    await fire("Notification");
    pass(14);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });

  it("does not remind while the transcript of a waiting session grows", async () => {
    const { fire, pass, write, take } = desk();
    await fire("Notification");
    pass(10);
    write();
    pass(14);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });

  it("reminds about an error, but not about a limit", async () => {
    const { fire, pass, take } = desk();
    await fire("StopFailure", "a", "server_error");
    await fire("StopFailure", "b", "rate_limit");
    pass(30);
    expect(take()).toEqual([error, limit, overdue]);
  });

  it("does not remind about a limit when an ordinary notification follows the stop", async () => {
    const { fire, pass, take } = desk();
    await fire("StopFailure", "s", "rate_limit");
    await fire("Notification");
    pass(30);
    expect(take()).toEqual([limit]);
  });

  it("does not remind early after a short sleep", async () => {
    const { supervisor, fire, pass, skip, take } = desk();
    await fire("Notification");
    pass(14);
    supervisor.suspend();
    skip(1);
    supervisor.resume();
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });

  it("sends nothing old at the start of the program", async () => {
    const { fire, pass, restart, take } = desk();
    await fire("UserPromptSubmit", "a");
    await fire("Notification", "b");
    pass(20);
    take();
    restart();
    pass(20);
    expect(take()).toEqual([]);
    await fire("UserPromptSubmit", "a");
    pass(10);
    expect(take()).toEqual([silent]);
  });

  it("sends nothing about a session that ended, was closed or finished", async () => {
    const { supervisor, fire, pass, take } = desk();
    await Promise.all(["ended", "closed", "finished"].map((id) => fire("UserPromptSubmit", id)));
    await fire("Notification", "asked");
    pass(9);
    expect(take()).toEqual([waiting]);
    await fire("SessionEnd", "ended");
    await fire("SessionEnd", "asked");
    await fire("Stop", "finished");
    supervisor.forget("claude-desktop:closed");
    pass(60);
    expect(take()).toEqual([]);
  });

  it("sends one notification per session when several go quiet at once", async () => {
    const { fire, pass, take } = desk();
    await Promise.all(["a", "b", "c"].map((id) => fire("UserPromptSubmit", id)));
    pass(60);
    expect(take()).toEqual([silent, silent, silent]);
  });

  it("does not count the time the computer slept", async () => {
    const { fire, pass, skip, take } = desk();
    await fire("UserPromptSubmit", "a");
    await fire("Notification", "b");
    pass(5);
    skip(600);
    expect(take()).toEqual([waiting]);
    pass(5);
    expect(take()).toEqual([silent]);
    pass(5);
    expect(take()).toEqual([overdue]);
  });

  it.each([4, -4])("sends nothing right after a gap of %i minutes in the clock", async (gap) => {
    const { fire, pass, skip, take } = desk();
    await fire("UserPromptSubmit", "a");
    await fire("Notification", "b");
    pass(9);
    skip(gap);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([silent]);
    pass(4);
    skip(gap);
    expect(take()).toEqual([]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });

  it("counts on when the transcript is touched without new content", async () => {
    const { fire, pass, write, take } = desk();
    await fire("Notification");
    write(100);
    pass(10);
    write(100);
    pass(5);
    expect(take()).toEqual([waiting, overdue]);
  });

  it.each([["grew", 101], ["was replaced by a smaller one", 99]])("starts the count again when the transcript %s", async (_what, size) => {
    const { fire, pass, write, take } = desk();
    await fire("Notification");
    write(100);
    pass(10);
    write(size);
    pass(14);
    expect(take()).toEqual([waiting]);
    pass(1);
    expect(take()).toEqual([overdue]);
  });
});

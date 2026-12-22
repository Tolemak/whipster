import { expect, it } from "vitest";
import { parseTasks } from "./ledger.ts";
import { liveAgents } from "./live.ts";

const sessions = [{ id: "a" }, { id: "b" }];
const run = { id: "1", from: "a", fromSource: "codex", toSource: "grok", background: true, state: "working", startedAt: 100 };

it("counts only open sessions when no agent has started", () => {
  expect(liveAgents(sessions, [])).toMatchObject({ called: 0, all: 2 });
  const tasks = parseTasks([
    { ...run, state: "queued" },
    { ...run, id: "2", startedAt: null },
    { ...run, id: "3", state: "done", decision: "wait", endedAt: 200 },
    { ...run, id: "4", background: false, to: "b" },
    { ...run, id: "5", to: "b" },
  ]);
  expect(liveAgents(sessions, tasks)).toMatchObject({ called: 0, all: 2, orphans: [] });
});

it("groups live agents by caller and counts a closed caller's run once in both totals", () => {
  const tasks = parseTasks([run, { ...run, id: "2" }, { ...run, id: "3", from: "b" }, { ...run, id: "4", from: "c" }]);
  const list = liveAgents(sessions, tasks);
  expect(list).toMatchObject({ called: 4, all: 6, orphans: [{ id: "4" }] });
  expect(list.groups).toMatchObject([{ called: 2, runs: [{ id: "1" }, { id: "2" }] }, { called: 1, runs: [{ id: "3" }] }]);
});

it("counts a manager and each of its parts once", () => {
  const part = { ...run, from: "background:1", parentId: "1", rootId: "1" };
  const tasks = parseTasks([
    { ...run, to: "background:1" },
    { ...part, id: "2", to: "background:2" },
    { ...part, id: "3", to: "background:3" },
  ]);
  const list = liveAgents(sessions, tasks);
  expect(list).toMatchObject({ called: 3, all: 5 });
  expect([list.groups.map(({ called }) => called), list.orphans.map(({ id }) => id)]).toEqual([[1, 0], ["2", "3"]]);
});

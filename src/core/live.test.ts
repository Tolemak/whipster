import { expect, it } from "vitest";
import { parseTasks } from "./ledger.ts";
import { arrangeTasks, liveAgents } from "./live.ts";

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

it("puts sessions at work or waiting first, then the newest, and keeps inactive ones apart", () => {
  const list = liveAgents(
    [
      { id: "old", state: "idle", lastSeen: 1 },
      { id: "new", state: "idle", lastSeen: 9 },
      { id: "waits", state: "waiting", lastSeen: 2 },
      { id: "works", state: "working", lastSeen: 3 },
      { id: "gone", state: "working", lastSeen: 8, inactive: true },
      { id: "a", state: "idle", lastSeen: 0, inactive: true },
    ],
    parseTasks([run]),
  );
  expect(list.groups.map(({ session }) => session.id)).toEqual(["works", "waits", "new", "old", "a"]);
  expect(list.inactive.map(({ session }) => session.id)).toEqual(["gone"]);
  expect(list.all).toBe(6);
});

it("orders tasks by what needs attention, then by activity, and tells ended ones apart", () => {
  const families = arrangeTasks(
    parseTasks([
      { ...run, id: "queued", state: "queued", sentAt: 900 },
      { ...run, id: "done", state: "done", endedAt: 800 },
      { ...run, id: "stuck", background: false, to: "away", startedAt: 950 },
      { ...run, id: "works", startedAt: 300 },
      { ...run, id: "waits", state: "done", decision: "wait", endedAt: 500 },
      { ...run, id: "root", state: "done", endedAt: 100 },
      { ...run, id: "part", parentId: "root", rootId: "root", startedAt: 400 },
      { ...run, id: "ended part", parentId: "root", rootId: "root", state: "failed", endedAt: 350 },
    ]),
    [{ id: "away", inactive: true }, { id: "b" }],
  );
  const named = (isLive: boolean) => families.filter((family) => family.isLive === isLive).map(({ root }) => root.id);
  expect(named(true)).toEqual(["waits", "root", "works", "queued"]);
  expect(named(false)).toEqual(["stuck", "done"]);
  const root = families.find((family) => family.root.id === "root");
  expect([root?.live.map(({ id }) => id), root?.ended.map(({ id }) => id)]).toEqual([["part"], ["ended part"]]);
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

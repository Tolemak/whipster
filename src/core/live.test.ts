import { expect, it } from "vitest";
import { parseTasks } from "./ledger.ts";
import { arrangeDesk, arrangeTasks, liveAgents, type Family } from "./live.ts";

const sessions = [{ id: "a" }, { id: "b" }];
const run = { id: "1", from: "a", fromSource: "codex", toSource: "grok", background: true, state: "working", startedAt: 100 };
const roots = (families: readonly Family[]) => families.map(({ root }) => root.id);

it("counts only open sessions when no agent has started", () => {
  expect(liveAgents(sessions, [])).toMatchObject({ called: 0, all: 2 });
  const tasks = parseTasks([
    { ...run, state: "queued" },
    { ...run, id: "2", startedAt: null },
    { ...run, id: "3", state: "done", decision: "wait", endedAt: 200 },
    { ...run, id: "4", background: false, to: "b" },
    { ...run, id: "5", to: "b" },
  ]);
  expect(liveAgents(sessions, tasks)).toMatchObject({ called: 0, all: 2 });
});

it("groups live agents by caller and counts a closed caller's run once in both totals", () => {
  const tasks = parseTasks([run, { ...run, id: "2" }, { ...run, id: "3", from: "b" }, { ...run, id: "4", from: "c" }]);
  const list = liveAgents(sessions, tasks);
  expect(list).toMatchObject({ called: 4, all: 6 });
  expect(list.groups).toMatchObject([{ called: 2 }, { called: 1 }]);
  expect(roots(arrangeDesk(sessions, tasks).strays)).toEqual(["4"]);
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

it("splits tasks by what they need and orders each list by activity", () => {
  const lists = arrangeTasks(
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
  expect([roots(lists.waiting), roots(lists.working), roots(lists.queued), roots(lists.ended)]).toEqual([
    ["waits"],
    ["root", "works"],
    ["queued"],
    ["stuck", "done"],
  ]);
  const [root] = lists.working;
  expect([root?.live.map(({ id }) => id), root?.ended.map(({ id }) => id)]).toEqual([["part"], ["ended part"]]);
});

it("lists every waiting change once, also a part of a task that runs or has ended", () => {
  const change = { ...run, state: "done", decision: "wait", endedAt: 500 };
  const lists = arrangeTasks(
    parseTasks([
      { ...run, id: "runs" },
      { ...change, id: "part of running", parentId: "runs", rootId: "runs", endedAt: 600 },
      { ...change, id: "whole" },
      { ...run, id: "its part", parentId: "whole", rootId: "whole", state: "done", endedAt: 400 },
      { ...run, id: "over", state: "done", endedAt: 300 },
      { ...change, id: "part of ended", parentId: "over", rootId: "over", endedAt: 700 },
      { ...change, id: "still busy", endedAt: 450 },
      { ...run, id: "busy part", parentId: "still busy", rootId: "still busy" },
    ]),
    sessions,
  );
  expect(roots(lists.waiting)).toEqual(["part of ended", "part of running", "whole", "still busy"]);
  expect(lists.waiting.map(({ ended }) => ended.length)).toEqual([0, 0, 1, 0]);
  expect(roots(lists.working)).toEqual(["still busy", "runs"]);
  expect(lists.working.map(({ live }) => live.map(({ id }) => id))).toEqual([["busy part"], []]);
  expect(roots(lists.ended)).toEqual(["over"]);
  expect(lists.ended[0]?.ended).toEqual([]);
});

it("lists a part without a stored root once, under its real root only when that is known", () => {
  const { waiting, working, queued, ended } = arrangeTasks(
    parseTasks([
      { ...run, id: "root" },
      { ...run, id: "part", parentId: "root", rootId: "root" },
      { ...run, id: "rootless", parentId: "part" },
      { ...run, id: "lost", parentId: "gone", state: "done", endedAt: 300 },
      { ...run, id: "part of lost", parentId: "lost", rootId: "lost", state: "queued" },
      { ...run, id: "lost change", parentId: "gone", state: "done", decision: "wait", endedAt: 200 },
    ]),
    sessions,
  );
  expect([roots(waiting), roots(working), roots(queued), roots(ended)]).toEqual([["lost change"], ["root"], ["part of lost"], ["lost"]]);
  expect(working[0]?.live.map(({ id }) => id)).toEqual(["part", "rootless"]);
});

it("keeps a long quiet working session among the working ones and folds the rest", () => {
  const desk = arrangeDesk(
    [
      { id: "fresh", state: "idle", lastSeen: 900 },
      { id: "quiet", state: "working", lastSeen: 1 },
      { id: "asks", state: "waiting", lastSeen: 2 },
      { id: "gone", state: "working", lastSeen: 3, inactive: true },
      { id: "a", state: "idle", lastSeen: 0, inactive: true },
      { id: "lead", state: "idle", lastSeen: 5 },
    ],
    parseTasks([run, { ...run, id: "2", from: "lead", to: "quiet", background: false }]),
  );
  const names = (rows: typeof desk.working) => rows.map(({ session }) => session.id);
  expect(names(desk.working)).toEqual(["asks", "quiet", "lead", "a"]);
  expect(desk.working.map(({ families }) => roots(families))).toEqual([[], [], ["2"], ["1"]]);
  expect([names(desk.finished), names(desk.inactive)]).toEqual([["fresh"], ["gone"]]);
});

it("counts a manager and each of its parts once", () => {
  const part = { ...run, from: "background:1", parentId: "1", rootId: "1" };
  const tasks = parseTasks([
    { ...run, to: "background:1" },
    { ...part, id: "2", to: "background:2" },
    { ...part, id: "3", to: "background:3" },
  ]);
  expect(liveAgents(sessions, tasks)).toMatchObject({ called: 3, all: 5, groups: [{ called: 1 }, { called: 0 }] });
  const desk = arrangeDesk(sessions, tasks);
  expect(desk.strays).toEqual([]);
  expect(desk.working[0]?.families[0]?.live.map(({ id }) => id)).toEqual(["2", "3"]);
});

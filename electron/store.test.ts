import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { keeper, makePrivateFolder, readJson, TaskFile } from "./store.ts";
import { makeHome, PRIVATE_MODE, removeHome } from "./test-home.ts";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    chmodSync: vi.fn<typeof fs.chmodSync>(fs.chmodSync),
    mkdirSync: vi.fn<typeof fs.mkdirSync>(fs.mkdirSync),
    renameSync: vi.fn<typeof fs.renameSync>(fs.renameSync),
  };
});

it("makes a folder private at once, not only with the later correction", ({ onTestFinished }) => {
  const home = makeHome("private");
  onTestFinished(() => removeHome(home));
  const folder = join(home, "new");
  vi.mocked(chmodSync).mockImplementationOnce(() => {});
  makePrivateFolder(folder, "linux");
  expect(mkdirSync).toHaveBeenCalledWith(folder, { recursive: true, mode: 0o700 });
  expect(chmodSync).toHaveBeenCalledWith(folder, 0o700);
  expect(statSync(folder).mode & 0o777).toBe(PRIVATE_MODE);
});

it("makes a folder on Windows without correcting its mode", ({ onTestFinished }) => {
  const home = makeHome("private");
  onTestFinished(() => removeHome(home));
  const folder = join(home, "new");
  vi.mocked(chmodSync).mockClear();
  makePrivateFolder(folder, "win32");
  expect(statSync(folder).isDirectory()).toBe(true);
  expect(chmodSync).not.toHaveBeenCalled();
});

it("saves the latest value when a directory blocking the file is removed", async ({ onTestFinished }) => {
  const home = makeHome("store");
  onTestFinished(() => removeHome(home));
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const file = join(home, "tasks.json");
  let last = 1;
  const save = keeper(file, () => ({ last }), 10);
  mkdirSync(file);
  expect(save).not.toThrow();
  last = 2;
  await removeHome(file);
  await vi.waitFor(() => expect(readJson(file)).toEqual({ last: 2 }));
});

it("reports a failing save once, not at every try, and then its end", async ({ onTestFinished }) => {
  const home = makeHome("store");
  onTestFinished(() => removeHome(home));
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const file = join(home, "tasks.json");
  const onProblem = vi.fn<(problem: string | null) => void>();
  const save = keeper(file, () => ({ last: 1 }), 10, onProblem);
  save();
  expect(onProblem).not.toHaveBeenCalled();
  await removeHome(file);
  mkdirSync(file);
  save();
  save();
  vi.advanceTimersByTime(50);
  expect(onProblem.mock.calls).toEqual([[expect.stringContaining("Error")]]);
  await removeHome(file);
  vi.advanceTimersByTime(10);
  expect(onProblem.mock.calls.slice(1)).toEqual([[null]]);
  expect(readJson(file)).toEqual({ last: 1 });
});

describe("the file with the tasks", () => {
  const WHOLE = JSON.stringify({ last: 12, tasks: [{ id: "11", text: 'Say "id": "99" and "last": 98' }, { id: "12", rootId: "11" }] }, null, 2);
  const CUT = WHOLE.slice(0, -20);
  let home: string;
  let file: string;
  const textOf = (path: string) => readFileSync(path, "utf8");
  const open = (onChange: () => void = () => {}) => new TaskFile(file, () => ({ last: 13, tasks: [] }), onChange, 10);

  beforeEach(({ onTestFinished }) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    home = makeHome("tasks");
    file = join(home, "tasks.json");
    onTestFinished(() => {
      log.mockRestore();
      return removeHome(home);
    });
  });

  it("is left as it is when nothing is wrong or it does not exist yet", () => {
    expect(open()).toMatchObject({ saved: {}, damaged: null, unsaved: null });
    writeFileSync(file, WHOLE);
    expect(open()).toMatchObject({ saved: JSON.parse(WHOLE), damaged: null, unsaved: null });
    expect(textOf(file)).toBe(WHOLE);
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([
    ["cut at the end", CUT, 12],
    ["cut at the start", WHOLE.slice(WHOLE.indexOf('"tasks"')), 12],
    ["empty", "", 0],
    ["without a list of tasks", '{ "last": 7 }', 7],
    ["full of zero bytes", "\0".repeat(50), 0],
  ])("is kept under a free name when it is %s, and its numbers are not used again", (_name, content, last) => {
    writeFileSync(file, content);
    writeFileSync(`${file}.damaged-1`, "earlier");
    const opened = open();
    expect(opened).toMatchObject({ saved: { last, tasks: [] }, damaged: `${file}.damaged-2`, unsaved: null });
    expect(open()).toMatchObject({ saved: { last }, damaged: null });
    opened.save();
    expect(readJson(file)).toEqual({ last: 13, tasks: [] });
    expect([textOf(`${file}.damaged-1`), textOf(`${file}.damaged-2`)]).toEqual(["earlier", content]);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("is never saved over while it cannot be moved, and that is reported once", ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    writeFileSync(file, CUT);
    const fail = () => {
      throw new Error("locked");
    };
    vi.mocked(renameSync).mockImplementationOnce(fail).mockImplementationOnce(fail).mockImplementationOnce(fail);
    const onChange = vi.fn<() => void>();
    const opened = open(onChange);
    expect(opened.damaged).toBe(file);
    opened.save();
    vi.advanceTimersByTime(10);
    expect([textOf(file), opened.unsaved, onChange.mock.calls.length]).toEqual([CUT, "Error: locked", 1]);
    vi.advanceTimersByTime(10);
    expect(opened).toMatchObject({ damaged: `${file}.damaged-1`, unsaved: null });
    expect([textOf(`${file}.damaged-1`), readJson(file)]).toEqual([CUT, { last: 13, tasks: [] }]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

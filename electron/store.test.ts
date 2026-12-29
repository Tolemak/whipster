import { chmodSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { keeper, makePrivateFolder, readJson } from "./store.ts";
import { makeHome, PRIVATE_MODE, removeHome } from "./test-home.ts";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    chmodSync: vi.fn<typeof fs.chmodSync>(fs.chmodSync),
    mkdirSync: vi.fn<typeof fs.mkdirSync>(fs.mkdirSync),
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

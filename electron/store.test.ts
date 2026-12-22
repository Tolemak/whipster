import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { keeper, readJson } from "./store.ts";
import { makeHome, removeHome } from "./test-home.ts";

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

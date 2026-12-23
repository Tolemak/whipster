import { lstatSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readJson, writeJson } from "./store.ts";
import { makeHome, removeHome } from "./test-home.ts";

it.skipIf(process.platform === "win32")("writes through a linked settings file and keeps the link", ({ onTestFinished }) => {
  const home = makeHome("store-link");
  onTestFinished(() => removeHome(home));
  const real = join(home, "real.json");
  const link = join(home, "settings.json");
  writeFileSync(real, "{}");
  symlinkSync(real, link);
  writeJson(link, { a: 1 });
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(readJson(real)).toEqual({ a: 1 });
});

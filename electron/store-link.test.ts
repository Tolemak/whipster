import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { readJson, writeJson } from "./store.ts";
import { makeHome, removeHome } from "./test-home.ts";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, realpathSync: vi.fn<(path: string) => string>(fs.realpathSync) };
});

it("writes to the file that a settings file resolves to and leaves the entry itself alone", ({ onTestFinished }) => {
  const home = makeHome("store-link");
  onTestFinished(() => removeHome(home));
  const real = join(home, "real.json");
  const link = join(home, "settings.json");
  writeFileSync(real, "{}");
  writeFileSync(link, "link");
  vi.mocked(realpathSync).mockReturnValueOnce(real);
  writeJson(link, { a: 1 });
  expect(realpathSync).toHaveBeenCalledWith(link);
  expect(readFileSync(link, "utf8")).toBe("link");
  expect(readJson(real)).toEqual({ a: 1 });
});

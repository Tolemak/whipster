import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { keeper, readJson } from "./store.ts";

it("keeps trying when the file cannot be written", async () => {
  const home = mkdtempSync(join(tmpdir(), "whipster-store-"));
  const file = join(home, "tasks.json");
  let last = 1;
  const save = keeper(file, () => ({ last }), 10);
  mkdirSync(file);
  expect(save).not.toThrow();
  last = 2;
  rmSync(file, { recursive: true });
  await vi.waitFor(() => expect(readJson(file)).toEqual({ last: 2 }));
  rmSync(home, { recursive: true, force: true });
});

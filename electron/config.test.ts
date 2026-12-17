import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOURCES } from "../src/core/types.ts";
import { ConfigFile } from "./config.ts";
import { readJson } from "./store.ts";

let home: string;
const open = () => new ConfigFile(home, "bridge");
const write = (value: unknown) =>
  writeFileSync(join(home, "config.json"), typeof value === "string" ? value : JSON.stringify(value));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "whipster-config-"));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("config.json", () => {
  it("takes over the settings from earlier versions", () => {
    writeFileSync(join(home, "settings.json"), '{"maxWhips":5}');
    writeFileSync(join(home, "routing.json"), '{"reserve":25}');
    open();
    const saved = readJson(join(home, "config.json"));
    expect(saved).toMatchObject({ $schema: "./config.schema.json", settings: { maxWhips: 5 }, routing: { reserve: 25 } });
    expect(readFileSync(join(home, "config.schema.json"), "utf8")).toContain("providers");
  });

  it("accepts a short file written by hand and keeps its own parts", () => {
    const codex = { read: ["a"], edit: ["b"] };
    write({
      note: "mine",
      commands: { codex },
      routing: { active: "Shop", flows: [{ name: "Shop", main: "codex", pools: [{ name: "tests", providers: ["grok"] }] }] },
    });
    const config = open();
    expect(config.routing).toMatchObject({ active: "Shop", flows: [{ id: "Shop", pools: [{ id: "tests", ask: true }] }] });
    expect(config.commands.codex).toMatchObject(codex);
    config.saveSettings({ ...config.settings, sound: false });
    expect(readJson(config.path)).toMatchObject({ note: "mine", commands: { codex }, settings: { sound: false } });
  });

  it("follows changes, keeps the last good settings and saves a broken file aside", async () => {
    const config = open();
    const changed = vi.fn<() => void>();
    const stop = config.watch(changed, 20);
    write({ settings: { maxWhips: 2 } });
    await vi.waitFor(() => expect(config.settings.maxWhips).toBe(2), 15_000);
    write("{ oops, much longer than before");
    await vi.waitFor(() => expect(config.problem).not.toBeNull(), 15_000);
    expect(config.settings.maxWhips).toBe(2);
    stop();
    config.saveRouting({ reserve: 40 });
    expect(config.problem).toBeNull();
    expect(readFileSync(`${config.path}.whipster.bak`, "utf8")).toContain("oops");
    expect(readJson(config.path)).toMatchObject({ settings: { maxWhips: 2 }, routing: { reserve: 40 } });
    expect(changed).toHaveBeenCalledTimes(2);
  }, 40_000);

  it("describes every kind of agent", () => {
    const schema = readFileSync("bridge/config.schema.json", "utf8");
    expect(SOURCES.filter((source) => !schema.includes(`"${source}"`))).toEqual([]);
  });
});

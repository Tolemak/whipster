import { chmodSync, mkdirSync, readFileSync, statSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOURCES } from "../src/core/types.ts";
import { ConfigFile } from "./config.ts";
import { readJson } from "./store.ts";
import { makeHome, PRIVATE_MODE, removeHome } from "./test-home.ts";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, chmodSync: vi.fn<typeof fs.chmodSync>(fs.chmodSync) };
});

let home: string;
const open = () => new ConfigFile(home, "bridge");
const write = (value: unknown) =>
  writeFileSync(join(home, "config.json"), typeof value === "string" ? value : JSON.stringify(value));

async function watchedFrom(path: string): Promise<void> {
  const text = readFileSync(path, "utf8");
  let seen = false;
  const see = () => {
    seen = true;
  };
  watchFile(path, { interval: 20 }, see);
  try {
    await vi.waitFor(() => {
      if (!seen) {
        writeFileSync(path, text);
      }
      expect(seen).toBe(true);
    }, 15_000);
  } finally {
    unwatchFile(path, see);
  }
}

beforeEach(() => {
  home = makeHome("config");
});

afterEach(async () => {
  await removeHome(home);
});

describe("config.json", () => {
  it("keeps its folder private, also one that is already open to others", () => {
    const created = join(home, "new");
    const existing = join(home, "old");
    mkdirSync(existing);
    chmodSync(existing, 0o755);
    for (const folder of [created, existing]) {
      expect(new ConfigFile(folder, "bridge", "linux").problem).toBeNull();
      expect(chmodSync).toHaveBeenLastCalledWith(folder, 0o700);
      expect(statSync(folder).mode & 0o777).toBe(PRIVATE_MODE);
    }
  });

  it("only offers regular Markdown files with valid role names after settings are saved", () => {
    const longest = "a".repeat(40);
    write({ settings: { rolesDir: home } });
    const config = open();
    config.saveSettings({ ...config.settings, sound: false });
    for (const name of ["example-role", longest, `${longest}a`, "Example", "bad_name", "a.b", "", "2"]) {
      writeFileSync(join(home, `${name}.md`), `Text for ${name}`);
    }
    mkdirSync(join(home, "directory.md"));
    writeFileSync(join(home, "other.txt"), "Other");
    const roles = open().roles();
    expect(Array.from(roles?.keys() ?? []).sort()).toEqual(["2", longest, "example-role"]);
    expect(roles?.get("example-role")?.()).toBe("Text for example-role");
  });

  it("distinguishes an unset role folder from a configured folder that is missing", () => {
    expect(open().roles()).toBeNull();
    write({ settings: { rolesDir: join(home, "missing") } });
    expect(open().roles()).toEqual(new Map());
  });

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

  it("follows changes, keeps the last good settings and saves a broken file aside", async ({ onTestFinished }) => {
    const config = open();
    const changed = vi.fn<() => void>();
    const stop = config.watch(changed, 20);
    onTestFinished(stop);
    await watchedFrom(config.path);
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

  it("keeps the weekly reserve and the expiring hours after settings and routing are saved, and describes both", () => {
    const rules = { weekReserve: { claude: 10, grok: 0 }, expiringHours: 12 };
    write({ routing: rules });
    const config = open();
    config.saveSettings({ ...config.settings, sound: false });
    config.saveRouting({ ...config.routing, reserve: 20 });
    expect(readJson(config.path)).toMatchObject({ routing: { ...rules, reserve: 20 } });
    expect(open().routing).toMatchObject({ ...rules, reserve: 20 });
    expect(readJson("bridge/config.schema.json")).toMatchObject({
      properties: { routing: { properties: { weekReserve: { type: "object", default: {} }, expiringHours: { type: "number", default: 0 } } } },
    });
  });

  it("reads the notice command, keeps it after settings are saved and describes it", () => {
    expect(open().notify).toBeUndefined();
    const notify = ["/opt/notice", "--to", ""];
    write({ notify });
    const config = open();
    expect(config.notify).toEqual(notify);
    config.saveSettings({ ...config.settings, sound: false });
    expect(open().notify).toEqual(notify);
    expect(readJson("bridge/config.schema.json")).toMatchObject({ properties: { notify: { type: "array", items: { type: "string" } } } });
  });

  it("describes every kind of agent", () => {
    const schema = readFileSync("bridge/config.schema.json", "utf8");
    expect(SOURCES.filter((source) => !schema.includes(`"${source}"`))).toEqual([]);
  });
});

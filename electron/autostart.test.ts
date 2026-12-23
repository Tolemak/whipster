import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CONNECT_FLAG, HEADLESS_FLAG, HIDDEN_FLAG, loginStart, runsHeadless, startsHidden, toolsToConnect, writeEntry } from "./autostart.ts";
import { makeHome, removeHome } from "./test-home.ts";

const plan = { platform: "win32" as NodeJS.Platform, packaged: true, enabled: true, home: "/home/ola", appImage: undefined };

describe("loginStart", () => {
  it("uses the login item on Windows with the hidden flag and on macOS without it", () => {
    expect(loginStart(plan)).toEqual({ kind: "item", openAtLogin: true, args: [HIDDEN_FLAG] });
    expect(loginStart({ ...plan, platform: "darwin", enabled: false })).toEqual({ kind: "item", openAtLogin: false, args: [] });
  });

  it("does nothing when not packaged or when Linux runs without an AppImage", () => {
    expect(loginStart({ ...plan, packaged: false })).toEqual({ kind: "none" });
    expect(loginStart({ ...plan, platform: "linux" })).toEqual({ kind: "none" });
    expect(loginStart({ ...plan, platform: "linux", appImage: "" })).toEqual({ kind: "none" });
  });

  it("writes a desktop entry on Linux and drops it when turned off", () => {
    const linux = { ...plan, platform: "linux" as NodeJS.Platform, appImage: "/opt/Whipster.AppImage" };
    const on = loginStart(linux);
    expect(on).toMatchObject({ kind: "entry", file: join("/home/ola", ".config", "autostart", "whipster.desktop") });
    expect(on.kind === "entry" ? on.content : "").toContain(`Exec="/opt/Whipster.AppImage" ${HIDDEN_FLAG}`);
    expect(loginStart({ ...linux, enabled: false })).toMatchObject({ kind: "entry", content: null });
  });
});

describe("writeEntry", () => {
  const folders: string[] = [];
  afterEach(() => Promise.all(folders.splice(0).map(removeHome)));

  it("creates the folder, writes the entry and removes it again", () => {
    const home = makeHome("autostart");
    folders.push(home);
    const file = join(home, ".config", "autostart", "whipster.desktop");
    writeEntry(file, "[Desktop Entry]\n");
    expect(readFileSync(file, "utf8")).toBe("[Desktop Entry]\n");
    writeEntry(file, "[Desktop Entry]\nName=Whipster\n");
    expect(readFileSync(file, "utf8")).toContain("Name=Whipster");
    writeEntry(file, null);
    expect(existsSync(file)).toBe(false);
    writeEntry(file, null);
  });
});

describe("startsHidden", () => {
  it("hides only a start from login and only when the setting allows it", () => {
    expect(startsHidden(["whipster", HIDDEN_FLAG], false, true)).toBe(true);
    expect(startsHidden(["whipster"], true, true)).toBe(true);
    expect(startsHidden(["whipster"], false, true)).toBe(false);
    expect(startsHidden(["whipster", HIDDEN_FLAG], true, false)).toBe(false);
  });
});

describe("toolsToConnect", () => {
  it.each([
    ["the next argument", [CONNECT_FLAG, "claude,codex"]],
    ["the same argument, with a space and a repeated name", [`${CONNECT_FLAG}=codex, claude,codex`]],
    ["two options", [CONNECT_FLAG, "codex", CONNECT_FLAG, "claude"]],
  ])("reads each listed tool once from %s", (_name, args) => {
    expect(toolsToConnect(["whipster", HEADLESS_FLAG, ...args])).toEqual(["claude", "codex"]);
  });

  it("connects nothing without the option", () => {
    expect(toolsToConnect(["whipster", HEADLESS_FLAG, "claude"])).toEqual([]);
  });

  it.each([
    ["a tool Whipster does not know", [CONNECT_FLAG, "claude,cursor"], 'not "cursor"'],
    ["another option instead of a list", [CONNECT_FLAG, HEADLESS_FLAG], 'not "--headless"'],
    ["a missing list", [CONNECT_FLAG], 'not ""'],
  ])("refuses %s and names the tools it takes", (_name, args, given) => {
    expect(() => toolsToConnect(["whipster", ...args])).toThrow(`--connect takes claude, codex, grok, opencode, separated by commas, ${given}`);
  });
});

describe("runsHeadless", () => {
  it("needs the headless flag", () => {
    expect(runsHeadless(["whipster", HEADLESS_FLAG])).toBe(true);
    expect(runsHeadless(["whipster", HIDDEN_FLAG])).toBe(false);
  });
});

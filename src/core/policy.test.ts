import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, isInside, isSafeCall, isSafeCommand } from "./policy.ts";

const CWD = "C:\\work\\app";

describe("isSafeCommand", () => {
  it.each(["npm test", " npm  run lint ", "git status", "git status --short", "git diff HEAD src/app.ts", "ls src"])(
    "allows %s",
    (command) => {
      expect(isSafeCommand(command, DEFAULT_RULES)).toBe(true);
    },
  );

  it.each([
    "",
    "npm install left-pad",
    "npm test -- --run evil",
    "npm testing",
    "git push",
    "git statusx",
    "git status; rm -rf .",
    "git status && rm x",
    "git status\nrm x",
    "git log | sh",
    "git diff > out.txt",
    "ls $(rm x)",
    "ls `rm x`",
    "ls $HOME",
    "ls %USERPROFILE%",
    "git diff --output=src/app.ts",
    "git diff --ext-diff",
    "git diff --no-index a b",
    "git -c core.pager=evil log",
    "git show HEAD:.env",
    "git show HEAD:config/.env.local",
    "git diff server.pem",
    "ls ../other",
    "ls /etc",
    "ls C:/Users",
    "ls ~/.ssh",
    "PAGER=evil git log",
  ])("leaves %j to the user", (command) => {
    expect(isSafeCommand(command, DEFAULT_RULES)).toBe(false);
  });

  it("never treats a bare wildcard as a rule", () => {
    expect(isSafeCommand("rm x", [" *", "*"])).toBe(false);
  });
});

describe("isInside", () => {
  it("compares whole path segments", () => {
    expect(isInside("c:/work/app/src", CWD)).toBe(true);
    expect(isInside(CWD, CWD)).toBe(true);
    expect(isInside("C:/work/app-two", CWD)).toBe(false);
    expect(isInside("C:/work/app/../secret", CWD)).toBe(false);
    expect(isInside("/Home/a", "/home")).toBe(false);
    expect(isInside("/home/a", "")).toBe(false);
  });
});

describe("isSafeCall", () => {
  const safe = (tool: string, input: Record<string, unknown>) => isSafeCall(tool, input, CWD, DEFAULT_RULES);

  it("allows reads inside the project only", () => {
    expect(safe("Read", { file_path: "C:\\work\\app\\src\\a.ts" })).toBe(true);
    expect(safe("Read", { file_path: "C:\\other\\a.ts" })).toBe(false);
    expect(safe("Read", {})).toBe(false);
    expect(safe("Glob", {})).toBe(true);
    expect(safe("Grep", { path: "C:/work/app/src" })).toBe(true);
    expect(safe("Grep", {})).toBe(false);
  });

  it.each([".env", ".env.local", ".npmrc", "credentials.json", "keys/server.pem", ".ssh/config"])(
    "asks before reading %s",
    (file) => {
      expect(safe("Read", { file_path: `C:/work/app/${file}` })).toBe(false);
    },
  );

  it("asks for everything else", () => {
    expect(safe("Write", { file_path: "C:/work/app/a.ts" })).toBe(false);
    expect(safe("mcp__mail__send", {})).toBe(false);
    expect(safe("Bash", { command: "npm test" })).toBe(true);
    expect(safe("Bash", { command: "npm test", dangerouslyDisableSandbox: true })).toBe(false);
  });
});

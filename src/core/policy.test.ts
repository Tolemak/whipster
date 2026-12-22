import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, isInside, isPlainCheck, isSafeCall, isSafeCommand, mainRepoOf } from "./policy.ts";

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

describe("isPlainCheck", () => {
  it.each([
    "npx some-pkg",
    "npx --yes any-package",
    "npm exec some-pkg",
    "npm --silent x some-pkg",
    "npm init some-pkg",
    "pnpm dlx some-pkg",
    "pnpm --filter app dlx some-pkg",
    "pnpm pnx some-pkg",
    "yarn dlx some-pkg",
    "yarn create some-pkg",
    "bunx some-pkg",
    "bun x some-pkg",
    "uvx some-pkg",
    "uv tool run some-pkg",
    "uv run --with=some-pkg pytest",
    "deno run npm:some-pkg",
    "pipx run some-pkg",
    "python -m pipx run some-pkg",
    "npm install left-pad",
    "npm i --save-dev left-pad && npm test",
    "npm add left-pad",
    "npm update left-pad",
    "npm install https://example.com/a.tgz",
    "pnpm add left-pad",
    "yarn global left-pad",
    "bun a left-pad",
    "python -m pip install left-pad",
    "python3 -mpip install left-pad",
    "python -m pip",
    "python -mpip",
    "python3 -m pip3.12",
    "python3 -mpip3.12",
    "python -m easy_install left-pad",
    "python -measy_install left-pad",
    "python -m ensurepip",
    "py -mensurepip",
    "uv run easy_install left-pad",
    "uv run pip download left-pad",
    "uv run pip3.12 wheel left-pad",
    "uv pip install left-pad",
    "python -m uv add left-pad",
    "uv run pip install left-pad",
    "php composer.phar require some/pkg",
    "php vendor/bin/composer require some/pkg",
    "uv run npm install left-pad",
    "go run -mod=mod golang.org/x/tools/cmd/stringer",
    "python -m pip.__main__ install left-pad",
    "uv run pip.exe install left-pad",
    "npm pack left-pad",
    "dotnet new install Some.Template",
    "mvn dependency:get -Dartifact=junit:junit:4.13.2",
    "uv add left-pad",
    "go run example.com/tool@latest",
    "go install ./cmd/tool",
    "cargo install tool",
    "composer require some/pkg",
    "bundle add rails",
    "dotnet tool install some-tool",
    "deno add jsr:@std/assert",
    "mvn org.example:some-plugin:1.0:run",
    "npm test --yes",
    "npm test -y",
    "npm test --yes=true",
    "npm test && pnpm dlx some-pkg",
  ])("requires approval when a background check can install packages with %s", (check) => {
    expect(isPlainCheck(check)).toBe(false);
  });

  it.each(["npm test", "npm run lint", "vitest run", "pytest", "npm ci && npm test", "uv run pytest", "npm install && npm test", "npm install --no-audit", "go test", "cargo test", "composer install", "bundle install", "mvn surefire:test", "php composer.phar install", "python -m pytest", "uv run npm test"])(
    "lets the lead approve %s without prompting the user",
    (check) => {
      expect(isPlainCheck(check)).toBe(true);
    },
  );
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

describe("mainRepoOf", () => {
  it("finds the repository of a linked Git worktree", () => {
    expect(mainRepoOf("gitdir: C:\\Git\\shop\\.git\\worktrees\\fix\n")).toBe("C:/Git/shop");
    expect(mainRepoOf("gitdir: /home/a/shop/.git/worktrees/fix")).toBe("/home/a/shop");
    expect(mainRepoOf("gitdir: /home/a/shop/.git/modules/sub")).toBeNull();
    expect(mainRepoOf("junk")).toBeNull();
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

  it.each(["**/*.ts", "*.{ts,tsx}", "src/**", "*"])("allows the file filter %s", (glob) => {
    expect(safe("Grep", { path: CWD, pattern: "x", glob })).toBe(true);
    expect(safe("Glob", { pattern: glob })).toBe(true);
  });

  it.each([".env", "**/.env*", "**/*.pem", "*.{ts,pem}", "{a,.env}", "*.e*", "*.*", "../**", "C:/Users/**", "/etc/*", "~/.ssh/*", "**/id_rsa"])(
    "asks about the file filter %s",
    (glob) => {
      expect(safe("Grep", { path: CWD, pattern: "x", glob })).toBe(false);
      expect(safe("Glob", { pattern: glob })).toBe(false);
    },
  );

  it.each(["git diff --outp x", "git log --ext", "git show --textcon", "git diff --no-inde a b"])("asks about the shortened option in %s", (command) => {
    expect(isSafeCommand(command, DEFAULT_RULES)).toBe(false);
  });

  it("asks for everything else", () => {
    expect(safe("Write", { file_path: "C:/work/app/a.ts" })).toBe(false);
    expect(safe("mcp__mail__send", {})).toBe(false);
    expect(safe("Bash", { command: "npm test" })).toBe(true);
    expect(safe("Bash", { command: "npm test", dangerouslyDisableSandbox: true })).toBe(false);
  });
});

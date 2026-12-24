import { describe, expect, it } from "vitest";
import { cannotRun, missingBash, OUTPUT_LIMIT, planCheck, withGitBash, withoutMarks, type Ended } from "./check.ts";

const MARK = "mark";

function reasonOf(check: string, ended: Partial<Ended>, { changed = [], platform = "linux" }: { changed?: readonly string[]; platform?: NodeJS.Platform } = {}): string | null {
  return cannotRun(planCheck(check, MARK), { code: 1, problem: "", stdout: "", stderr: "", ...ended }, changed, platform);
}

describe("the steps of a check", () => {
  it("marks where each step starts and hides the marks from the output", () => {
    const plan = planCheck("npm ci && npm test", MARK);
    expect(plan.command).toBe("npm ci && echo mark-1&& >&2 echo mark-1&& npm test");
    expect(withoutMarks(plan, "added 3\nmark-1\r\n1 failed\n")).toBe("added 3\n1 failed\n");
  });

  it.each([
    "npm test",
    'node -e "a && b"',
    "npm ci && npm test || echo no",
    "npm ci && npm test; echo done",
    "(npm ci && npm test)",
    'echo "$(echo "a && b")"',
    'node -e "x(\\"a && b\\")"',
    "npm ci & npm test && echo done",
    "npm ci && ",
  ])("leaves %s as it is", (check) => {
    expect(planCheck(check, MARK)).toMatchObject({ command: check, steps: [check] });
  });

  it.each([
    ["uv venv", "uv venv --allow-existing"],
    ["uv venv .venv --python 3.13", "uv venv --allow-existing .venv --python 3.13"],
    ["uv venv --clear", "uv venv --clear"],
    ["uv venv -c .venv", "uv venv -c .venv"],
    ["uv venv --allow-existing", "uv venv --allow-existing"],
    ["uv sync", "uv sync"],
  ])("runs %s as %s, so a second try does not stop at the existing environment", (check, command) => {
    expect(planCheck(check, MARK).command).toBe(command);
  });
});

describe("a check that could not run", () => {
  it("is one whose shell did not start", () => {
    expect(reasonOf("npm test", { code: null, problem: "spawn /bin/sh ENOENT" })).toContain("spawn /bin/sh ENOENT");
  });

  it.each([
    [127, "sh: 1: vitest: not found", "not found (exit code 127)"],
    [126, "sh: 1: ./check.sh: Permission denied", "could not be executed (exit code 126)"],
  ])("is one that ends with code %i and says %s", (code, stderr, reason) => {
    expect(reasonOf("npm test", { code, stderr })).toContain(reason);
  });

  it.each([
    "'vitest' is not recognized as an internal or external command,\r\noperable program or batch file.\r\nnpm error code 1\r\n",
    "Nazwa 'vitest' nie jest rozpoznawana jako polecenie wewn\uFFFDtrzne lub zewn\uFFFDtrzne,\r\nprogram wykonywalny lub plik wsadowy.\r\n",
  ])("is one whose command Windows does not know: %s", (stderr) => {
    expect(reasonOf("npm test", { stdout: "> shop@1.0.0 test\r\n> vitest run\r\n", stderr }, { platform: "win32" })).toContain("'vitest'");
    expect(reasonOf("npm test", { stderr })).toBeNull();
    expect(reasonOf("python check.py", { code: 9009 }, { platform: "win32" })).toContain("exit code 9009");
  });

  it.each([
    "ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.\n\nPlease set the JAVA_HOME variable in your environment to match the\nlocation of your Java installation.\n",
    "The JAVA_HOME environment variable is not defined correctly,\nthis environment variable is needed to run this program.\n",
    "ERROR: JAVA_HOME is set to an invalid directory: C:\\jdk\n",
    "Error: JAVA_HOME not found in your environment.\n",
  ])("tells what to do when Java is missing: %s", (stderr) => {
    expect(reasonOf("gradlew.bat test", { stderr }, { platform: "win32" })).toMatch(/JAVA_HOME.+Set it to the folder of a JDK/u);
    expect(reasonOf("./gradlew test", { stderr })).toContain("JAVA_HOME");
  });

  it("names Git for Windows when bash is the empty WSL stub, also in its two-byte output", () => {
    const stdout = Array.from("Windows Subsystem for Linux has no installed distributions.\r\n", (letter) => `${letter}\0`).join("");
    expect(reasonOf("bash check.sh", { stdout }, { platform: "win32" })).toContain("Install Git for Windows");
    expect(reasonOf("bash check.sh", { stdout })).toBeNull();
  });

  it.each(["npm ci && npm test", "uv venv && uv pip install -e . && pytest", ". .venv/bin/activate && pytest", "yarn && yarn test", "CI=1 pnpm install && pnpm test"])(
    "is one whose setup step failed: %s",
    (check) => {
      expect(reasonOf(check, { stderr: "getaddrinfo ENOTFOUND registry.example.com" })).toMatch(/^The setup step ".+" failed/u);
    },
  );

  it.each(["yarn", "yarn install --frozen-lockfile", "yarn --immutable", "yarn --cwd frontend", "yarn --cwd=frontend install", "yarn --cwd frontend install --frozen-lockfile"])(
    "takes %s for an install",
    (step) => {
      expect(reasonOf(`${step} && yarn build`, { stderr: "no network" })).toContain("The setup step");
    },
  );

  it.each(["yarn --cwd frontend test", "yarn --cwd frontend run lint", "yarn --silent test", "yarn --version", "yarn -v"])("does not take %s for an install", (step) => {
    expect(reasonOf(`${step} && yarn build`, { stderr: "expected 2 to be 3" })).toBeNull();
  });

  it("names the setup step that failed, not an earlier one", () => {
    const stdout = "Creating virtual environment\nmark-1\nResolving\n";
    expect(reasonOf("uv venv && uv sync && pytest", { stdout, stderr: "mark-1\nno network" })).toContain('"uv sync"');
  });
});

describe("a check that ran and failed", () => {
  it.each<[string, string, Partial<Ended>]>([
    ["the tests after a finished setup", "npm ci && npm test", { stdout: "added 3 packages\nmark-1\nexpected 2 to be 3\n" }],
    ["a last step that is the check itself", "npm ci", { stderr: "npm error code ENOTFOUND" }],
    ["a step that is no setup", "npm run lint && npm test", { stderr: "unused variable" }],
    ["as many failed tests as the code of a missing command", "npx mocha", { code: 127, stdout: "  4 passing\n  127 failing\n" }],
    ["tests that talk about JAVA_HOME", "npm test", { stdout: "JAVA_HOME is not set\nTests: 1 failed, 2 passed\n" }],
    ["an assertion about a missing command", "node check.js", { code: 127, stderr: "AssertionError: tool: not found" }],
    ["a program ended by a signal", "npm test", { code: null }],
    ["a failure without output", "npm test", {}],
  ])("stays failed: %s", (_name, check, ended) => {
    expect(reasonOf(check, ended)).toBeNull();
    expect(reasonOf(check, ended, { platform: "win32" })).toBeNull();
  });

  it("stays failed when so much was printed that the step is unknown", () => {
    expect(reasonOf("npm ci && npm test", { stdout: "x".repeat(OUTPUT_LIMIT) })).toBeNull();
  });

  it("stays failed when the project's own install script broke, not a dependency", () => {
    const failed = (path: string) => `npm error code 1\nnpm error path ${path}\nnpm error command failed\nnpm error command sh -c tsc\n`;
    expect(reasonOf("npm ci && npm test", { stderr: failed("/runs/whipster-1") })).toBeNull();
    expect(reasonOf("npm ci && npm test", { stderr: failed("/runs/whipster-1/node_modules/sharp") })).toContain("npm ci");
    expect(reasonOf("pnpm install && pnpm test", { stdout: "ELIFECYCLE  Command failed with exit code 1." })).toBeNull();
  });

  it("stays failed when the change may be why Java or bash is missing", () => {
    const changed = ["package.json"];
    expect(reasonOf("npm test", { stderr: "ERROR: JAVA_HOME is not set" }, { changed })).toBeNull();
    expect(reasonOf("npm test", { stdout: "Windows Subsystem for Linux has no installed distributions." }, { changed, platform: "win32" })).toBeNull();
  });

  it.each([
    ["gradlew.bat test", "package.json", false],
    ["npm ci && ./gradlew test", "package.json", false],
    ["./gradlew test", "pyproject.toml", false],
    ["npm test", "app/build.gradle", false],
    ["npm-check test", "package.json", false],
    ["npm test", "package.json", true],
    ["pnpm.cmd test", "app/package.json", true],
    ["yarn test", "package.json", true],
    ["bun test", "package.json", true],
    ["./gradlew test", "app/build.gradle.kts", true],
    ["gradlew.bat test", "gradle.properties", true],
    ["./gradlew test", "gradle/wrapper/gradle-wrapper.properties", true],
    ["sh verify.sh", "scripts/verify.sh", true],
    ["make test", "tools/java.env", true],
  ])("judges a missing Java in %s after a change of %s: the agent's doing is %s", (check, file, isOwn) => {
    const mark = check.includes("&&") ? "mark-1\n" : "";
    const stderr = `${mark}ERROR: JAVA_HOME is not set\nread from java.env`;
    expect(reasonOf(check, { stdout: mark, stderr }, { changed: [file] }) === null).toBe(isOwn);
  });

  it("does not blame a changed package.json for the empty WSL stub in a step that runs no script of it", () => {
    const stdout = "Windows Subsystem for Linux has no installed distributions.";
    expect(reasonOf("bash check.sh", { stdout }, { changed: ["package.json"], platform: "win32" })).toContain("Install Git for Windows");
  });

  it("stays failed when the change itself may be the cause", () => {
    expect(reasonOf("npm ci && npm test", {}, { changed: ["app/package-lock.json"] })).toBeNull();
    expect(reasonOf("npm test", { code: 127, stderr: "sh: 1: vitst: not found" }, { changed: ["package.json"] })).toBeNull();
    expect(reasonOf("./scripts/check.sh", { code: 126 }, { changed: ["scripts/check.sh"] })).toBeNull();
    expect(reasonOf("npm test", { code: 127 }, { changed: ["src/cart.ts"] })).not.toBeNull();
  });
});

describe("bash on Windows", () => {
  const GIT = "C:\\Program Files\\Git";
  const STUB = "C:\\Windows\\System32";
  const APPS = "C:\\Users\\ola\\AppData\\Local\\Microsoft\\WindowsApps";
  const pathWith = (folders: readonly string[], files: readonly string[], extra: NodeJS.ProcessEnv = {}, platform: NodeJS.Platform = "win32") =>
    withGitBash({ Path: folders.join(";"), ...extra }, platform, (file) => files.includes(file));

  it.each([STUB, APPS])("is Git Bash when the first one on the path is the stub in %s", (stub) => {
    const env = pathWith([stub, `${GIT}\\cmd`], [`${stub}\\bash.exe`, `${GIT}\\cmd\\git.exe`, `${GIT}\\bin\\bash.exe`]);
    expect(env).toEqual({ Path: `${GIT}\\bin;${stub};${GIT}\\cmd` });
  });

  it("is found from any git.exe, or in the usual folder when Git is not on the path", () => {
    const bash = `${GIT}\\bin\\bash.exe`;
    expect(pathWith([STUB, `${GIT}\\mingw64\\bin`], [`${GIT}\\mingw64\\bin\\git.exe`, bash]).Path).toMatch(/^C:\\Program Files\\Git\\bin;/u);
    expect(pathWith([STUB], [`${STUB}\\bash.exe`, bash], { PROGRAMFILES: "C:\\Program Files" }).Path).toBe(`${GIT}\\bin;${STUB}`);
  });

  it("stays as it is when it is a real one, Git Bash is missing or the system is not Windows", () => {
    const files = [`${STUB}\\bash.exe`, "C:\\msys64\\usr\\bin\\bash.exe", `${GIT}\\cmd\\git.exe`];
    const real = ["C:\\msys64\\usr\\bin", STUB, `${GIT}\\cmd`];
    expect(pathWith(real, [...files, `${GIT}\\bin\\bash.exe`]).Path).toBe(real.join(";"));
    expect(pathWith([STUB, `${GIT}\\cmd`], files).Path).toBe(`${STUB};${GIT}\\cmd`);
    expect(pathWith([STUB, `${GIT}\\cmd`], [...files, `${GIT}\\bin\\bash.exe`], {}, "linux").Path).toBe(`${STUB};${GIT}\\cmd`);
  });
});

describe("a check that needs bash on Windows", () => {
  const STUB = "C:\\Windows\\System32";
  const GIT = "C:\\Program Files\\Git\\bin";
  const missing = (check: string, folders: readonly string[], platform: NodeJS.Platform = "win32") =>
    missingBash(planCheck(check, MARK), { Path: folders.join(";") }, platform, (file) => [`${STUB}\\bash.exe`, `${GIT}\\bash.exe`].includes(file));

  it.each(["bash check.sh", "npm ci && bash.exe ./check.sh", "CI=1 bash -c 'make'", "bash check.sh 2>&1", "bash -c 'a || b'"])("says before %s that bash is missing", (check) => {
    expect(missing(check, [STUB])?.reason).toContain("the only bash on this computer is the one of the Windows Subsystem for Linux");
    expect(missing(check, ["C:\\tools"])?.reason).toMatch(/there is no bash.+not started.+Git for Windows/u);
  });

  it("names the step that needs it and keeps the ones before it", () => {
    expect(missing("npm ci && npm test && bash check.sh && npm run lint", [STUB])).toMatchObject({
      step: "bash check.sh",
      before: planCheck("npm ci && npm test ", MARK).command,
    });
    expect(missing("bash check.sh && npm test", [STUB])).toMatchObject({ step: "bash check.sh", before: "" });
  });

  it("judges a bash behind another operator by what the shell says about it", () => {
    const stderr = "'bash' is not recognized as an internal or external command,\r\noperable program or batch file.\r\n";
    expect(reasonOf("npm test || bash report.sh", { stderr }, { platform: "win32" })).toContain("'bash' is not recognized");
    expect(reasonOf("npm test || bash report.sh", { stdout: "Tests: 1 failed, 2 passed\n", stderr }, { platform: "win32" })).toBeNull();
  });

  it.each(["npm test || bash report.sh", "bash check.sh || npm test", "bash check.sh & npm test", "npm test; bash report.sh", "npm test", 'node -e "bash"', "git bash-completion", "rebash x"])("lets %s run", (check) => {
    expect(missing(check, [STUB])).toBeNull();
  });

  it("lets the check run with a real bash first on the path, or outside Windows", () => {
    expect(missing("bash check.sh", [GIT, STUB])).toBeNull();
    expect(missing("bash check.sh", [STUB], "linux")).toBeNull();
  });
});

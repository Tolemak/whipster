import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";
import { CHECK_OUTPUT_LIMIT, endOf, parseCheckFailure, type CheckFailure } from "../src/core/ledger.ts";
import { redact } from "../src/core/redact.ts";

export const OUTPUT_LIMIT = 200_000;
const ENDING = 8;
const QUOTED = /"[^"]*"|'[^']*'/gu;
const NESTED = /\\["'&]|\$\(|`/u;
const OTHER_SYNTAX = /[|;()^#"']|(?<!&)&(?!&)|&&&/u;
const NEW_VENV = /^(\s*uv\s+venv)(?!\S)(?!.*\s(?:--clear|-c|--allow-existing)(?!\S))/u;
const SETUP = new RegExp(
  `^(?:\\w+=\\S* )*(?:${[
    "(?:npm|pnpm) (?:ci|install|i)(?!\\S)",
    "yarn(?: --(?:cwd|cache-folder|modules-folder|global-folder|link-folder|network-timeout|network-concurrency|registry|mutex|use-yarnrc)(?: |=)\\S+| -(?!-?(?:v|h|version|help)(?!\\S))-?[\\w-]+(?:=\\S+)?)*(?: install(?!\\S)|$)",
    "bun install(?!\\S)",
    "(?:(?:python[\\d.]*|py)(?: -\\S+)*? -m )?pip[\\d.]* install(?!\\S)",
    "(?:python[\\d.]*|py)(?: -\\S+)*? -m venv(?!\\S)",
    "uv (?:venv|sync|pip install|pip sync)(?!\\S)",
    "poetry install(?!\\S)",
    "pipenv (?:install|sync)(?!\\S)",
    "composer install(?!\\S)",
    "bundle install(?!\\S)",
    "cargo fetch(?!\\S)",
    "go mod download(?!\\S)",
    "dotnet restore(?!\\S)",
    "(?:(?:\\.|source|call) )?\\S*[\\\\/]activate(?:\\.bat)?$",
  ].join("|")})`,
  "u",
);
const BUILD_FILE =
  /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-(?:lock|workspace)\.yaml|yarn\.lock|bun\.lockb?|\.npmrc|\.yarnrc(?:\.yml)?|pyproject\.toml|(?:uv|poetry)\.lock|\.python-version|requirements.*\.(?:txt|in)|setup\.(?:py|cfg)|Pipfile(?:\.lock)?|composer\.(?:json|lock)|Gemfile(?:\.lock)?|go\.(?:mod|sum)|Cargo\.(?:toml|lock)|global\.json|.+\.(?:csproj|props|targets)|Makefile)$/iu;
const RESULTS =
  /^\s*(?:FAIL(?:ED|URES?)?\b|not ok \d|--- FAIL|Tests?:|Tests run:|Ran \d+ tests?\b)|(?<![\w.@-])\d+ (?:tests?|specs?|examples?|failed|passed|failing|passing|failures?|errors?)\b|\bAssertionError\b|\berror TS\d|[✗✖✕×]/imu;
const NPM_LINE = /^npm (?:error|ERR!|warn|WARN|notice)(?:\s|$)/u;
const NPM_SCRIPT = /^npm (?:error|ERR!) command /mu;
const NPM_OWN_PATH = /^npm (?:error|ERR!) path (?!.*node_modules)/mu;
const NO_JAVA = /^(?:error:\s*)?(?:the\s+)?JAVA_HOME\b.*\b(?:not set|not defined|not found|invalid directory)\b|Unable to locate a Java Runtime/iu;
const NO_WSL = /Windows Subsystem for Linux|Podsystem Windows dla systemu Linux|WSL_E_DEFAULT_DISTRO_NOT_FOUND|execvpe\(\/bin\/bash\) failed/iu;
const OWN_FILES: readonly (readonly [RegExp, RegExp])[] = [
  [
    /(?<![\w.:-])(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?(?![\w.:-])/iu,
    /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-(?:lock|workspace)\.yaml|yarn\.lock|bun\.lockb?|\.npmrc|\.yarnrc(?:\.yml)?)$/iu,
  ],
  [
    /(?<![\w.:-])gradlew?(?:\.bat)?(?![\w.:-])/iu,
    /^(?:.+\.gradle(?:\.kts)?|gradle(?:-wrapper)?\.properties|gradle-wrapper\.jar|gradlew(?:\.bat)?|.+\.versions\.toml)$/iu,
  ],
];
const UNKNOWN_COMMAND = /^'.+' is not recognized as an internal or external command|^Nazwa '.+' nie jest rozpoznawana jako polecenie/iu;
const WSL_FOLDER = /[\\/](?:system32|sysnative|syswow64|windowsapps)[\\/]*$/iu;
const BASH_CALL = /^[\s(]*(?:\w+=\S*\s+)*bash(?:\.exe)?(?=$|[\s;&|)<>])/iu;
const OTHER_WAY = /\|\||(?<![&<>])&(?![&>])/u;
const BASH_FILES = ["bash.exe", "bash.cmd", "bash.bat"];

const JAVA_REASON = "JAVA_HOME does not point to a Java installation. Set it to the folder of a JDK and restart Whipster, because checks get its environment.";
const WSL_REASON = "bash is the Windows Subsystem for Linux here, and it has no working distribution. Install Git for Windows, so that Whipster can use Git Bash.";

export interface Plan {
  readonly command: string;
  readonly steps: readonly string[];
  readonly mark: string;
}

export interface Ended {
  readonly code: number | null;
  readonly problem: string;
  readonly stdout: string;
  readonly stderr: string;
}

function stepsOf(check: string): readonly string[] {
  const bare = check.replace(QUOTED, (quoted) => "_".repeat(quoted.length));
  if (NESTED.test(check) || OTHER_SYNTAX.test(bare)) {
    return [check];
  }
  const cuts = Array.from(bare.matchAll(/&&/gu), ({ index }) => index);
  const steps = [...cuts, check.length].map((end, at) => check.slice(at === 0 ? 0 : (cuts[at - 1] ?? 0) + 2, end));
  return steps.some((step) => step.trim() === "") ? [check] : steps;
}

const commandOf = (steps: readonly string[], mark: string) =>
  steps.reduce((line, step, at) => `${line}&& echo ${mark}-${at}&& >&2 echo ${mark}-${at}&&${step}`);

export function planCheck(check: string, mark: string): Plan {
  const steps = stepsOf(check).map((step) => step.replace(NEW_VENV, "$1 --allow-existing"));
  return { command: commandOf(steps, mark), steps, mark };
}

const marksOf = ({ mark }: Plan) => new RegExp(`${mark}-(\\d+)[ \\r]*\\n?`, "gu");

export function withoutMarks(plan: Plan, output: string): string {
  return output.replace(marksOf(plan), "");
}

function lastStep(plan: Plan, stdout: string): number | null {
  const last = Array.from(stdout.matchAll(marksOf(plan))).at(-1)?.[1];
  if (last !== undefined) {
    return Number(last);
  }
  return stdout.length < OUTPUT_LIMIT ? 0 : null;
}

function sinceMark(plan: Plan, output: string): string {
  const last = Array.from(output.matchAll(marksOf(plan))).at(-1);
  return last === undefined ? output : output.slice(last.index + last[0].length);
}

function stepAt(plan: Plan, at: number | null): string {
  return (at === null ? plan.steps.join("&&") : (plan.steps[at] ?? "")).trim().replace(/\s+/gu, " ");
}

export interface Exit extends Ended {
  readonly signal: string | null;
  readonly timedOut: boolean;
}

export function failureDetails(plan: Plan, { code, signal, timedOut, problem, stdout, stderr }: Exit, env: NodeJS.ProcessEnv): CheckFailure | undefined {
  const own = (text: string) => redact(sinceMark(plan, text).replaceAll("\0", ""), env).trim();
  const [out, errors] = [own(stdout), own(stderr)];
  const half = CHECK_OUTPUT_LIMIT / 2;
  const late = errors === "" ? "" : endOf(errors, Math.max(half, CHECK_OUTPUT_LIMIT - out.length));
  const room = CHECK_OUTPUT_LIMIT - late.length;
  const early = out === "" || room <= 0 ? "" : endOf(out, room);
  const output = problem === "" ? [early, late].filter(Boolean).join("\n") : redact(problem, env);
  const step = redact(stepAt(plan, lastStep(plan, stdout)), env);
  const parsed = parseCheckFailure({ step, code, signal, timedOut });
  return parsed === undefined ? undefined : { ...parsed, output };
}

function endingOf(output: string): readonly string[] {
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !NPM_LINE.test(line))
    .slice(-ENDING);
}

function environmentError(ending: readonly string[], isWindows: boolean): string | null {
  if (ending.some((line) => NO_JAVA.test(line))) {
    return JAVA_REASON;
  }
  return isWindows && ending.some((line) => NO_WSL.test(line)) ? WSL_REASON : null;
}

export function cannotRun(plan: Plan, { code, problem, stdout, stderr }: Ended, changed: readonly string[], platform: NodeJS.Platform): string | null {
  if (problem !== "") {
    return `The shell could not start: ${problem}`;
  }
  if (code === null || code === 0) {
    return null;
  }
  const at = lastStep(plan, stdout);
  const step = stepAt(plan, at);
  const output = `${sinceMark(plan, stdout)}\n${sinceMark(plan, stderr)}`.replaceAll("\0", "");
  const ending = endingOf(output);
  const names = changed.map((path) => posix.basename(path)).filter((name) => name !== "");
  const isNamed = names.some((name) => step.includes(name));
  const isWindows = platform === "win32";
  const environment = environmentError(ending, isWindows);
  const mayBeCause = (name: string) =>
    environment === null ? BUILD_FILE.test(name) : OWN_FILES.some(([program, files]) => program.test(step) && files.test(name));
  const isOwnDoing = isNamed || names.some((name) => mayBeCause(name) || ending.some((line) => line.includes(name)));

  if (at !== null && at < plan.steps.length - 1 && SETUP.test(step)) {
    const isOwnScript = output.includes("ELIFECYCLE") || (NPM_SCRIPT.test(output) && NPM_OWN_PATH.test(output));
    return isOwnScript || isOwnDoing ? null : `The setup step "${step}" failed, so the check itself did not start.`;
  }
  if (RESULTS.test(output) || isNamed) {
    return null;
  }
  if (isOwnDoing) {
    return null;
  }
  if (environment !== null) {
    return environment;
  }
  const unknown = isWindows ? ending.slice(-2).find((line) => UNKNOWN_COMMAND.test(line)) : undefined;
  if (unknown !== undefined) {
    return `A command was not found: ${unknown}`;
  }
  if (code === 126) {
    return "A command could not be executed (exit code 126).";
  }
  return code === 127 || (isWindows && code === 9009) ? `A command was not found (exit code ${code}).` : null;
}

const pathKey = (env: NodeJS.ProcessEnv, name: string) => Object.keys(env).find((key) => key.toUpperCase() === name) ?? name;

function foldersIn(env: NodeJS.ProcessEnv): readonly string[] {
  const path = env[pathKey(env, "PATH")] ?? "";
  return path.split(win32.delimiter).map((folder) => folder.replaceAll('"', "")).filter((folder) => folder !== "");
}

export interface MissingBash {
  readonly step: string;
  readonly before: string;
  readonly reason: string;
}

export function missingBash(
  plan: Plan,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  exists: (file: string) => boolean = existsSync,
): MissingBash | null {
  const needsBash = (item: string) => BASH_CALL.test(item) && !OTHER_WAY.test(item);
  const at = platform === "win32" ? plan.steps.findIndex((item) => needsBash(item.replace(QUOTED, "_"))) : -1;
  const step = plan.steps[at];
  if (step === undefined) {
    return null;
  }
  const bash = foldersIn(env).find((folder) => BASH_FILES.some((file) => exists(win32.join(folder, file))));
  if (bash !== undefined && !WSL_FOLDER.test(bash)) {
    return null;
  }
  const found = bash === undefined ? "there is no bash on this computer" : "the only bash on this computer is the one of the Windows Subsystem for Linux";
  return {
    step: step.trim(),
    before: at === 0 ? "" : commandOf(plan.steps.slice(0, at), plan.mark),
    reason: `The step "${step.trim()}" needs bash, but ${found}, so it was not started. Install Git for Windows, so that Whipster can use Git Bash.`,
  };
}

export function withGitBash(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, exists: (file: string) => boolean = existsSync): NodeJS.ProcessEnv {
  if (platform !== "win32") {
    return env;
  }
  const keyOf = (name: string) => pathKey(env, name);
  const key = keyOf("PATH");
  const path = env[key] ?? "";
  const folders = foldersIn(env);
  const holding = (file: string) => folders.find((folder) => exists(win32.join(folder, file)));
  const bash = holding("bash.exe");
  if (bash !== undefined && !WSL_FOLDER.test(bash)) {
    return env;
  }
  const git = holding("git.exe");
  const local = env[keyOf("LOCALAPPDATA")];
  const programs = [env[keyOf("PROGRAMFILES")], env[keyOf("PROGRAMFILES(X86)")], local === undefined ? undefined : win32.join(local, "Programs")];
  const roots = [
    ...(git === undefined ? [] : [win32.dirname(git), win32.dirname(win32.dirname(git))]),
    ...programs.flatMap((folder) => (folder === undefined ? [] : [win32.join(folder, "Git")])),
  ];
  const home = roots.map((root) => win32.join(root, "bin")).find((folder) => exists(win32.join(folder, "bash.exe")));
  return home === undefined ? env : { ...env, [key]: [home, path].join(win32.delimiter) };
}

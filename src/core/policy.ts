import { asString } from "./json.ts";

export const DEFAULT_RULES: readonly string[] = [
  "pwd",
  "ls *",
  "git status *",
  "git diff *",
  "git log *",
  "git show *",
  "git branch --show-current",
  "npm test",
  "npm run test",
  "npm run lint",
  "npm run typecheck",
  "npx tsc --noEmit",
  "pytest",
  "cargo test",
  "go test ./...",
];

const SHELL_SYNTAX = /[;&|<>`$(){}\r\n%^!\\"'*?[\]#]/u;
const UNSAFE_ARGUMENT = /^(?:--outp|--ext|--textc|--no-ind)|\.\.|^[/~]|^[a-z]:/iu;
const HIDDEN_PATH = /(?:[=:,]|^-\w+)[/~]|[=,][a-z]:/iu;
const CHECKER =
  /^(?:npm|pnpm|yarn|bun|node|deno|tsc|vitest|jest|eslint|oxlint|pytest|python3?|py|uv|ruff|mypy|cargo|go|php|composer|phpunit|make|dotnet|mvn|gradle|bundle|rake|(?:\.\/)?(?:gradlew|mvnw|vendor\/bin\/[\w-]+))$/u;
const AUTO_INSTALL = /^(?:--yes|-y)(?:=|$)/iu;
const PACKAGE_RUNNER = /^(?:npx|bunx|uvx|pipx|dlx|pnx)$/iu;
const PYTHON_INSTALLER = /^(?:pip[\d.]*|easy_install|ensurepip)(?:\.__main__)?$/iu;
const INSTALL = /^(?:i|in|ins|inst\w*|isnt\w*|isntall|install-\w+|it|cit|a|add|up|update|upgrade|udpate|link|ln|pack)$/iu;
const FETCHERS: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:npm|pnpm|yarn|bun)$/u, /^(?:exec|x|create|init|global)$/iu],
  [/^(?:python3?|py)$/u, /^-m(?:pip|easy_install|ensurepip)/iu],
  [/^pip[\d.]*$/u, /^(?:install|download|wheel)$/iu],
  [/^easy_install$/u, /./u],
  [/^uv$/u, /^(?:(?:tool|pip|add)$|--with(?:=|$))/iu],
  [/^go$/u, /^(?:get|install|-mod=mod)$|@/iu],
  [/^cargo$/u, /^(?:install|add)$/iu],
  [/^composer$/u, /^(?:require|req|r|global|create-project)$/iu],
  [/^bundle$/u, /^add$/iu],
  [/^dotnet$/u, /^(?:add|tool|install)$/iu],
  [/^deno$/u, /^(?:(?:add|install)$|npm:|jsr:|https?:)/iu],
  [/^(?:mvn|(?:\.\/)?mvnw)$/u, /^[^:=]+:[^:]+:|^dependency:get$/u],
];
const OUTWARD = /(?:^|:)(?:publish|unpublish|deploy|release|push|upload|login)(?:$|:)|^(?:-g|--global|--location=global)$/iu;
const SENSITIVE =
  /(?:^|[\\/:=])(?:\.env[^\\/]*|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.git-credentials|auth\.json|credentials[^\\/]*|secrets?[^\\/]*|id_(?:rsa|ed25519|ecdsa)[^\\/]*|[^\\/]*\.(?:pem|key|pfx|p12|kdbx))(?:$|[\\/])/iu;
const OUTSIDE_GLOB = /\.\.|^[/~\\]|^[a-z]:/iu;
const HIDDEN_GLOB = /(?:^|[\\/])\.|\.[^\\/]*[*?[\]]/u;
const GLOB_FIELDS: Readonly<Record<string, string>> = { Glob: "pattern", Grep: "glob" };
const READ_TOOLS: Readonly<Record<string, string>> = { Read: "file_path", Glob: "path", Grep: "path" };

export function canonical(path: string): string {
  const slashes = path.replaceAll("\\", "/").replace(/\/+$/u, "");
  return /^[a-z]:/iu.test(slashes) ? slashes.toLowerCase() : slashes;
}

export function mainRepoOf(gitFile: string): string | null {
  const gitdir = /^gitdir:\s*(.+?)\s*$/mu.exec(gitFile)?.[1]?.replaceAll("\\", "/");
  const at = gitdir?.lastIndexOf("/.git/worktrees/") ?? -1;
  return gitdir === undefined || at <= 0 ? null : gitdir.slice(0, at);
}

export function isInside(path: string, folder: string): boolean {
  const child = canonical(path);
  const parent = canonical(folder);
  if (parent === "" || child.split("/").includes("..")) {
    return false;
  }
  return child === parent || child.startsWith(`${parent}/`);
}

function matchesRule(command: string, rule: string): boolean {
  if (!rule.endsWith(" *")) {
    return command === rule;
  }
  const prefix = rule.slice(0, -2);
  return prefix !== "" && (command === prefix || command.startsWith(`${prefix} `));
}

export function isSafeCommand(command: string, rules: readonly string[]): boolean {
  const trimmed = command.trim();
  if (trimmed === "" || SHELL_SYNTAX.test(trimmed)) {
    return false;
  }
  const words = trimmed.split(/\s+/u);
  if (words.some((word) => SENSITIVE.test(word))) {
    return false;
  }
  const line = words.join(" ");
  return rules.some((rule) => {
    if (!matchesRule(line, rule)) {
      return false;
    }
    return !rule.endsWith(" *") || !words.slice(1).some((word) => UNSAFE_ARGUMENT.test(word));
  });
}

function runsPackage(words: readonly string[]): boolean {
  return words.slice(1).some((word) => PACKAGE_RUNNER.test(word)) || words.some((_, index) => fetches(words.slice(index)));
}

function fetches([program = "", ...args]: readonly string[]): boolean {
  const command = program.replace(/^.*\//u, "").replace(/\.(?:phar|exe|cmd|bat|__main__)$/iu, "");
  if (/^(?:python3?|py)$/u.test(command) && args.some((arg, index) => arg === "-m" && PYTHON_INSTALLER.test(args[index + 1] ?? ""))) {
    return true;
  }
  const install = /^(?:npm|pnpm|yarn|bun)$/u.test(command) ? args.findIndex((arg) => INSTALL.test(arg)) : -1;
  if (install >= 0 && args.slice(install + 1).some((arg) => !arg.startsWith("-"))) {
    return true;
  }
  return FETCHERS.some(([tool, word]) => tool.test(command) && args.some((arg) => word.test(arg)));
}

export function isPlainCheck(check: string): boolean {
  return check.split(" && ").every((part) => {
    const words = part.trim().split(/\s+/u);
    const isUnsafe = (word: string) =>
      [UNSAFE_ARGUMENT, HIDDEN_PATH, SENSITIVE, OUTWARD, AUTO_INSTALL].some((pattern) => pattern.test(word));
    return CHECKER.test(words[0] ?? "") && !SHELL_SYNTAX.test(part) && !words.some(isUnsafe) && !runsPackage(words);
  });
}

function isSafeGlob(glob: string): boolean {
  const parts = glob.split(/[{},\s]+/u).filter((part) => part !== "");
  return parts.every((part) => ![OUTSIDE_GLOB, HIDDEN_GLOB, SENSITIVE].some((pattern) => pattern.test(part)) && !SENSITIVE.test(`.${part}`));
}

export function isSafeCall(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  cwd: string,
  rules: readonly string[],
): boolean {
  if (toolName === "Bash") {
    return input.dangerouslyDisableSandbox !== true && isSafeCommand(asString(input.command), rules);
  }
  const field = READ_TOOLS[toolName];
  if (field === undefined) {
    return false;
  }
  if (!isSafeGlob(asString(input[GLOB_FIELDS[toolName] ?? ""]))) {
    return false;
  }
  const path = asString(input[field]);
  if (path === "") {
    return toolName === "Glob";
  }
  return isInside(path, cwd) && !SENSITIVE.test(path);
}

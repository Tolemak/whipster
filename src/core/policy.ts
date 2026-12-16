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
const UNSAFE_ARGUMENT = /^(?:--output|--ext-diff|--textconv|--no-index)|\.\.|^[/~]|^[a-z]:/iu;
const HIDDEN_PATH = /(?:[=:,]|^-\w+)[/~]|[=,][a-z]:/iu;
const SENSITIVE =
  /(?:^|[\\/:=])(?:\.env[^\\/]*|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.git-credentials|auth\.json|credentials[^\\/]*|secrets?[^\\/]*|id_(?:rsa|ed25519|ecdsa)[^\\/]*|[^\\/]*\.(?:pem|key|pfx|p12|kdbx))(?:$|[\\/])/iu;
const READ_TOOLS: Readonly<Record<string, string>> = { Read: "file_path", Glob: "path", Grep: "path" };

export function canonical(path: string): string {
  const slashes = path.replaceAll("\\", "/").replace(/\/+$/u, "");
  return /^[a-z]:/iu.test(slashes) ? slashes.toLowerCase() : slashes;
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

export function isPlainCheck(check: string): boolean {
  return check.split(" && ").every((part) => {
    const words = part.trim().split(/\s+/u);
    const isUnsafe = (word: string) => [UNSAFE_ARGUMENT, HIDDEN_PATH, SENSITIVE].some((pattern) => pattern.test(word));
    return part.trim() !== "" && !SHELL_SYNTAX.test(part) && !words.some(isUnsafe);
  });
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
  const path = asString(input[field]);
  if (path === "") {
    return toolName === "Glob";
  }
  return isInside(path, cwd) && !SENSITIVE.test(path);
}

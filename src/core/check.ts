import { HIDDEN_PATH, SENSITIVE } from "./policy.ts";

type Kind = "syntax" | "quote" | "root" | "outward" | "global" | "fetch" | "secret" | "path" | "network" | "remove" | "git" | "inline";
type Problem = readonly [kind: Kind, word: string];

const REASONS: Readonly<Record<Kind, string>> = {
  syntax: "is shell syntax other than &&. Put that step in a script inside the project and run the script, or join plain commands with &&.",
  quote: "is not a quote in every shell. Use double quotes instead.",
  root: "runs as another user. Use a command that works without it.",
  outward: "looks like it publishes, deploys or signs in. Use a command that only builds or tests.",
  global: "installs outside the project. Install into the project instead, for example with npm ci or .venv/bin/pip.",
  fetch: "can install a package that is not a known test tool. Add it to the project's own files and install from them, for example with npm ci or pip install -r requirements.txt.",
  secret: "is a name used for secret files. Leave it out of the command.",
  path: "points outside the project. Use a relative path inside it, without .. in it.",
  network: "connects to another computer. Use a command that works inside the project.",
  remove: "deletes files in bulk. Leave it out: the check starts in a fresh worktree.",
  git: "can change the repository or run other programs. Use only git commands that read, such as git diff --check.",
  inline: "runs code or a command given in the line. Put it in a script inside the project and run the script, or call the program directly.",
};

const TOKEN = /&&|[^\S\r\n]+|"([^"$`\\%!^\r\n]*)"|([^\s;&|<>`$(){}%^!\\"'[\]#]+)/guy;
const SYNTAX = /\|\||>>|<<|\$[({]|[;&|<>`$(){}\r\n%^!\\"'[\]#]/u;
const QUOTED_SYNTAX = /^"[^"$`\\%!^\r\n]*(\$[({]|[$`\\%!^\r\n])[^"]*"/u;
const PATTERN = /[*?]/u;
const HIDDEN_PART = /(?:^|[/=:,])\.(?!\.?(?:\/|$))/u;
const OUTSIDE = /^[/~]|^[a-z]:|(?<!\.)\.\.(?:$|[/:,])/iu;
const ROOT = /^(?:sudo|su|doas|pkexec|runas)$/u;
const NETWORK = /^(?:ssh|scp|sftp|rsync|curl|wget)$/u;
const ASSIGNMENT = /^[a-z_]\w*=/iu;
const GLOBAL = /^(?:-g|--global|--location(?:=global)?)$|^npm_config_(?:global|location|prefix)=/iu;
const OUTWARD = [
  /(?:^|[:=])(?:publish|unpublish|deploy|release|push|upload|login)(?:$|:|[_-][^./]*$)/iu,
  /(?:^|:)(?:publish|unpublish|deploy|release|push|upload|login)[A-Z]/u,
];
const OUTWARD_PROGRAM = /(?:^|[_-])(?:publish|unpublish|deploy|release|push|upload|login)(?:$|[._-])/iu;
const STARTER = /^(?:run|exec|source|\.|time|nice|timeout|\d+[smh]?|(?:ba|z|da|k|fi)?sh|pwsh|powershell|python[\d.]*|py|node|bun|deno|tsx|perl|ruby|php)$/u;
const SHELL_WORD = /^(?:eval|exec|command|builtin|trap)$/u;
const WRAPPER = /^(?:env|xargs|nohup|setsid|parallel|busybox)$/u;
const VENV = /^(?:venv|virtualenv)$/u;
const PYTHON = /^(?:python[\d.]*|py)$/u;
const INLINE: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:ba|z|da|k|fi)?sh$/u, /^-[^-]*c|^--command/u],
  [/^(?:pwsh|powershell)$/u, /^-(?:c|e(?!x))|\s/iu],
  [PYTHON, /^-[^-mWX]*c/u],
  [/^(?:node|nodejs|bun|deno|tsx)$/u, /^(?:-p?e|-p$|--eval|--print|eval$)/u],
  [/^(?:perl|ruby)[\d.]*$/u, /^-[^-IMmrCDdFKTWx]*[eE]/u],
  [/^php[\d.]*$/u, /^(?:-[rBRE]|--run)/u],
  [/^(?:lua|rscript|osascript|julia|elixir|groovy)$/u, /^(?:-e|--eval)/u],
];
const COMMAND_ARGUMENT: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:npx|npm)$/u, /^(?:-c|--call?)=/u],
  [/^find$/u, /^-(?:exec|ok)(?:dir)?$/u],
  [/^[gmn]?awk$/u, /[({]/u],
];
const GIT_READS =
  /^(?:status|diff|log|show|rev-parse|rev-list|ls-files|ls-tree|grep|blame|describe|merge-base|cat-file|check-ignore|check-attr|diff-index|diff-files|diff-tree|show-ref|for-each-ref|shortlog|name-rev|fsck|version|help)$/u;
const GIT_BRANCH_READS = /^(?:--show-current|--list|--all|--remotes|-[arv]+)$/u;
const GIT_UNSAFE = /^(?:--outp|--ext|--textc|--no-ind|--open|-O)/u;

const TEST_TOOL =
  /^(?:pytest(?:-(?:cov|xdist|asyncio|mock|django|timeout|randomly|benchmark|playwright))?|coverage|tox|nox|ruff|mypy|pyright|basedpyright|black|isort|flake8|pylint|bandit|hypothesis|pre-commit|codespell|ansible-lint|yamllint|sqlfluff|shellcheck(?:-py)?|vitest|@vitest\/coverage-(?:v8|istanbul)|jest|mocha|ava|c8|nyc|tsx|tsc|typescript|vue-tsc|svelte-check|eslint|oxlint|prettier|stylelint|knip|markdownlint-cli2?|(?:@biomejs\/)?biome|playwright|@playwright\/test|cypress)(?:(?:==|@)v?\d[\w.]*|@latest)?$/u;
const BASE_PACKAGE = /^(?:pip|setuptools|wheel)$/u;
const PACKAGE_OPTION = /^(?:-p|--package|--from|--with|--spec)$/u;
const FILE_OPTION = /^(?:-r|--requirement|-c|--constraint|-e|--editable)$/u;
const PACKAGE_RUNNER = /^(?:npx|bunx|uvx|dlx|pnx)$/u;
const NODE_PACKAGES = /^(?:npm|pnpm|yarn|bun)$/u;
const PIP = /^pip[\d.]*$/u;
const INSTALL = /^(?:i|in|ins|inst\w*|isnt\w*|isntall|install-\w+|it|cit|a|add|up|update|upgrade|udpate|link|ln|pack)$/iu;
const INSTALLER = /^(?:easy_install|ensurepip)$/u;
const GLOBAL_TOOLS: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:apt|apt-get|brew|dnf|yum|apk|zypper|choco|winget|scoop|snap|port|gem|conda|mamba)$/u, /^(?:install|add|upgrade|update|remove)$/iu],
  [/^pacman$/u, /^-/u],
  [PIP, /^(?:--user|--break-system-packages)$/u],
  [/^cargo$/u, /^install$/iu],
  [/^go$/u, /^install$/iu],
  [/^pipx$/u, /^(?:install\S*|inject|upgrade\S*|runpip|ensurepath)$/iu],
];
const FETCHERS: readonly (readonly [RegExp, RegExp])[] = [
  [NODE_PACKAGES, /^(?:(?:create|init|global)$|(?:--yes|-y)(?:=|$))/iu],
  [/^(?:uv|poetry|pdm|pixi|rye|bundle|cargo)$/u, /^add$/iu],
  [/^go$/u, /^(?:get|-mod=mod)$|@/iu],
  [/^composer$/u, /^(?:require|req|r|global|create-project)$/iu],
  [/^dotnet$/u, /^(?:add|install|update)$/iu],
  [/^deno$/u, /^(?:(?:add|install)$|npm:|jsr:|https?:)/iu],
  [/^mvnw?$/u, /^[^:=]+:[^:]+:|^dependency:get$/u],
];

const isProblem = (found: readonly (readonly string[])[] | Problem): found is Problem => typeof found[0] === "string";
const isOption = (word: string) => word.startsWith("-");
const bare = (word: string) => word.replace(/\.(?:phar|exe|cmd|bat|__main__)$/iu, "").toLowerCase();
const programOf = (word: string) => bare(word.replace(/^.*\//u, ""));
const attachedModule = (word: string) => {
  const module = /^-\w*?m((?:pip[\d.]*|pipx|uv|easy_install|ensurepip)(?:\.__main__)?)$/iu.exec(word)?.[1];
  return module === undefined ? [word] : ["-m", module];
};

function unknownPackage(names: string): string | undefined {
  return names.split(",").find((name) => !TEST_TOOL.test(name));
}

function fromRunner(args: readonly string[]): string | undefined {
  const start = args.findIndex((word, at) => !isOption(word) && !PACKAGE_OPTION.test(args[at - 1] ?? ""));
  const options = start < 0 ? args : args.slice(0, start);
  const named = options.flatMap((word, at) => {
    const [option = "", value] = word.split("=", 2);
    return PACKAGE_OPTION.test(option) ? [value ?? options[at + 1] ?? ""] : [];
  });
  return [...named, ...args.slice(options.length, options.length + 1)].map(unknownPackage).find((name) => name !== undefined);
}

function fromUv(args: readonly string[]): string | undefined {
  const names = args.flatMap((word, at) => (word === "--with" ? [args[at + 1] ?? ""] : word.startsWith("--with=") ? [word.slice(7)] : []));
  const tool = args.indexOf("tool");
  const unknown = names.map(unknownPackage).find((name) => name !== undefined);
  if (unknown !== undefined || tool < 0) {
    return unknown;
  }
  return args[tool + 1] === "run" ? fromRunner(args.slice(tool + 2)) : "tool";
}

function fromPip(args: readonly string[]): string | undefined {
  const start = args.findIndex((word) => /^(?:install|download|wheel)$/iu.test(word));
  return start < 0
    ? undefined
    : args
        .slice(start + 1)
        .find((word, at, rest) => !isOption(word) && !FILE_OPTION.test(rest[at - 1] ?? "") && !/^\.(?:\/|$)/u.test(word) && !BASE_PACKAGE.test(word) && !TEST_TOOL.test(word));
}

function fromNode(args: readonly string[]): string | undefined {
  const runner = args.findIndex((word) => /^(?:exec|x)$/iu.test(word));
  const install = args.findIndex((word) => INSTALL.test(word));
  const named = install < 0 ? undefined : args.slice(install + 1).find((word) => !isOption(word) && !TEST_TOOL.test(word));
  return named ?? (runner < 0 ? undefined : fromRunner(args.slice(runner + 1)));
}

const NAMED_PACKAGES: readonly (readonly [RegExp, (args: readonly string[]) => string | undefined])[] = [
  [PACKAGE_RUNNER, fromRunner],
  [/^pipx$/u, (args) => fromRunner(args.slice(args.indexOf("run") + 1))],
  [/^uv$/u, fromUv],
  [PIP, fromPip],
  [/^(?:npm|pnpm|yarn|bun|pipenv)$/u, fromNode],
];

function matching(rules: readonly (readonly [RegExp, RegExp])[], program: string, args: readonly string[]): string | undefined {
  const pattern = rules.find(([tool]) => tool.test(program))?.[1];
  return args.find((word) => pattern?.test(word) === true);
}

function packageProblem(program: string, args: readonly string[]): Problem | null {
  const linked = NODE_PACKAGES.test(program) && args.length === 1 && /^(?:link|ln)$/iu.test(args[0] ?? "") ? args[0] : undefined;
  const installed = matching(GLOBAL_TOOLS, program, args) ?? linked;
  if (installed !== undefined) {
    return ["global", `${program} ${installed}`];
  }
  const word = INSTALLER.test(program)
    ? program
    : (matching(FETCHERS, program, args) ?? NAMED_PACKAGES.find(([tool]) => tool.test(program))?.[1](args));
  return word === undefined ? null : ["fetch", word];
}

function inlineProblem(program: string, args: readonly string[]): Problem | null {
  const command = matching(COMMAND_ARGUMENT, program, args);
  if (command !== undefined) {
    return ["inline", `${program} ${command}`];
  }
  const flag = INLINE.find(([interpreter]) => interpreter.test(program))?.[1];
  if (flag === undefined) {
    return null;
  }
  for (const [at, word] of args.entries()) {
    if (flag.test(word)) {
      return ["inline", `${program} ${word}`];
    }
    const isScript = !/^[-+]/u.test(word) && !/^[-+]/u.test(args[at - 1] ?? "");
    if (isScript || (PYTHON.test(program) && /^-\w*m$/u.test(word))) {
      return null;
    }
  }
  return null;
}

function gitProblem(args: readonly string[]): Problem | null {
  let at = 0;
  while (isOption(args[at] ?? "")) {
    const option = args[at] ?? "";
    if (!/^(?:-C|-P|--no-pager|--version|--help)$/u.test(option)) {
      return ["git", `git ${option}`];
    }
    at += option === "-C" ? 2 : 1;
  }
  const command = args[at];
  if (command === undefined) {
    return null;
  }
  const rest = args.slice(at + 1);
  const reads = GIT_READS.test(command) || (command === "branch" && rest.every((word) => GIT_BRANCH_READS.test(word)));
  const unsafe = rest.find((word) => GIT_UNSAFE.test(word));
  return reads && unsafe === undefined ? null : ["git", reads ? `${unsafe}` : `git ${command}`];
}

function removeProblem(program: string, args: readonly string[]): Problem | null {
  const flag = program === "rm" ? /^-[a-z]*r|^--r/iu : program === "find" ? /^-delete$/u : null;
  const word = args.find((arg) => flag?.test(arg) === true);
  return word === undefined ? null : ["remove", `${program} ${word}`];
}

function wordProblem(word: string): Problem | null {
  const names = word.split("=").map(bare);
  const rules: readonly (readonly [Kind, boolean])[] = [
    ["root", names.some((name) => ROOT.test(name))],
    ["network", names.some((name) => NETWORK.test(name))],
    ["global", GLOBAL.test(word)],
    ["outward", OUTWARD.some((pattern) => pattern.test(word))],
  ];
  const kind = rules.find(([, applies]) => applies)?.[0];
  return kind === undefined ? null : [kind, word];
}

function outwardProgram(words: readonly string[]): Problem | null {
  let starts = true;
  for (const word of words) {
    if (!isOption(word) && !ASSIGNMENT.test(word)) {
      const program = programOf(word);
      if (starts && OUTWARD_PROGRAM.test(program)) {
        return ["outward", word];
      }
      starts = STARTER.test(program);
    }
  }
  return null;
}

function wrapperProblem(words: readonly string[]): Problem | null {
  const first = words.find((word) => !ASSIGNMENT.test(word)) ?? "";
  if (SHELL_WORD.test(first)) {
    return ["inline", first];
  }
  const makesVenv = words.some((word) => VENV.test(programOf(word)));
  const wrapper = words.find((word) => WRAPPER.test(bare(word)) && !(makesVenv && word === "env" && word !== first));
  return wrapper === undefined ? null : ["inline", wrapper];
}

function isSecret(word: string): boolean {
  return SENSITIVE.test(word) || (PATTERN.test(word) && (HIDDEN_PART.test(word) || SENSITIVE.test(word.replace(/[*?]+/gu, ""))));
}

function partsOf(check: string): readonly (readonly string[])[] | Problem {
  const parts: string[][] = [[]];
  let end = 0;
  let joins = false;
  for (const [token = "", quoted, plain] of check.matchAll(TOKEN)) {
    end += token.length;
    const text = quoted ?? plain;
    const words = parts.at(-1) ?? [];
    if (token === "&&") {
      parts.push([]);
    } else if (text !== undefined) {
      words.push(joins ? `${words.pop() ?? ""}${text}` : text);
    }
    joins = text !== undefined;
  }
  const rest = check.slice(end);
  if (rest !== "") {
    return [rest.startsWith("'") ? "quote" : "syntax", QUOTED_SYNTAX.exec(rest)?.[1] ?? SYNTAX.exec(rest)?.[0] ?? rest];
  }
  return parts.some((words) => words.length === 0) ? ["syntax", "&&"] : parts;
}

function valueProblem(word: string): Problem | null {
  const value = ASSIGNMENT.test(word) && /\s/u.test(word) ? word.slice(word.indexOf("=") + 1) : "";
  const words = value.split(/[\s;&|<>()]+/u).filter((piece) => piece !== "");
  return words.length === 0 ? null : partProblem(words);
}

function partProblem(written: readonly string[]): Problem | null {
  const secret = written.find(isSecret);
  if (secret !== undefined) {
    return ["secret", secret];
  }
  const outside = written.find((word) => OUTSIDE.test(word) || HIDDEN_PATH.test(word));
  if (outside !== undefined) {
    return ["path", outside];
  }
  if (written[0] === "cd") {
    return written.length === 2 && !isOption(written[1] ?? "") ? null : ["path", written.join(" ")];
  }
  const words = written.flatMap(attachedModule);
  const found = [...written.map(valueProblem), ...words.map(wordProblem)].find((problem) => problem !== null) ??wrapperProblem(words) ?? outwardProgram(words);
  if (found !== null) {
    return found;
  }
  for (const [at, word] of words.entries()) {
    const args = words.slice(at + 1);
    const program = programOf(word);
    const problem =
      inlineProblem(program, args) ??
      packageProblem(program, args) ??
      removeProblem(bare(word), args) ??
      (bare(word) === "git" ? gitProblem(args) : null);
    if (problem !== null) {
      return problem;
    }
  }
  return null;
}

export function checkProblem(check: string): string | null {
  const parts = partsOf(check);
  const problem = isProblem(parts) ? parts : parts.map(partProblem).find((found) => found !== null);
  return problem ? `The check needs approval because "${problem[1]}" ${REASONS[problem[0]]}` : null;
}

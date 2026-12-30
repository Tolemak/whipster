import { HIDDEN_PATH, SENSITIVE } from "./policy.ts";

type Kind = "syntax" | "quote" | "root" | "outward" | "remote" | "global" | "fetch" | "secret" | "path" | "network" | "remove" | "git" | "inline";
type Problem = readonly [kind: Kind, word: string];

const REASONS: Readonly<Record<Kind, string>> = {
  syntax: "is shell syntax other than &&. Put that step in a script inside the project and run the script, or join plain commands with &&.",
  quote: "is not a quote in every shell. Use double quotes instead.",
  root: "runs as another user. Use a command that works without it.",
  outward: "looks like it publishes, deploys or signs in. Use a command that only builds or tests.",
  remote: "is a tool that can change or delete cloud resources, servers, accounts or databases. Use a command that only builds or tests.",
  global: "installs outside the project. Install into the project instead, for example with npm ci or .venv/bin/pip.",
  fetch: "can install a package that is not a known build or test tool. Add it to the project's own files and install from them, for example with npm ci or pip install -r requirements.txt.",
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
const HIDDEN_PART = /(?:^|[/=:,])\.(?!\.?(?:\/|$))[^/]*[*?]/u;
const OUTSIDE = /^~|^\/(?!(?:p|property|t|target|v|verbosity):)|^[a-z]:|(?<!\.)\.\.(?:$|[/:,])/iu;
const LOCAL_URL = /\b(?!file:)[a-z][\w+.-]*:\/\/(?:[\w.:-]+@)?(?:localhost|127\.0\.0\.1)(?=[:/]|$)[^\s,=]*/giu;
const CONTAINER_PATH = /^(?:(?:-w|--workdir) \/|(?:-v|--volume) \.(?:\/[^:.]*)?:\/)/u;
const ROOT = /^(?:sudo|su|doas|pkexec|runas)$/u;
const NETWORK = /^(?:ssh|scp|sftp|rsync|curl|wget)$/u;
const ASSIGNMENT = /^[a-z_]\w*=/iu;
const GLOBAL_SETTING = /^(?:npm_config_(?:global|location|prefix)=|(?:UV_SYSTEM_PYTHON|UV_BREAK_SYSTEM_PACKAGES|PIP_USER|PIP_BREAK_SYSTEM_PACKAGES)=(?!(?:0|false|no|off)?$))/iu;
const GLOBAL_OPTION = /^(?:-g|--global(?:=(?!false$).*)?|--location(?:=global)?)$/iu;
const JOINED_GLOBAL_OPTION = /^-(?=[A-Za-z]*g)[aBCcDdEFfgHhiLlmNnOPpqrSsvwy]{2,}$/u;
const OUTWARD = [
  /(?:^|[:=])(?:publish|unpublish|deploy|release|push|upload|login)(?:$|:|[_-][^./]*$)/iu,
  /(?:^|:)(?:publish|unpublish|deploy|release|push|upload|login)[A-Z]/u,
  /^--push(?:$|=(?!false$))|,push=true|PublishProfile=/iu,
];
const CAMEL_BORDER = /[a-z\d](?=[A-Z])|[A-Z](?=[A-Z][a-z])/gu;
const OUTWARD_PROGRAM = /(?:^|[.:_-])(?:publish|unpublish|deploy|release|push|upload|login)(?:$|[.:_-])/iu;
const NOT_OUTWARD = [
  /^(?:(?:-C|--prefix|--cwd|--dir|--directory|--project|--features|--tests|--skip-tags) |dotnet publish$)/u,
  /(?:^(?:-[cpt]|--?config(?:uration)?|--profile|--target) |=|\s-\S*:)release[\w-]*$/iu,
  /\s(?:(?:test|lint|check|e2e):|build:release$|-Dtest=|(?:\S*\/)?(?:(?:__)?tests?(?:__)?\/|test[_-])|\S*(?:\.(?:test|spec)\.|_test\.py$)|(?:\S*\/)?[A-Z]\w*Test\.php$)/u,
];
const REMOTE_TOOL = new RegExp(
  `^(?:${[
    "terraform|tofu|opentofu|terragrunt|pulumi|packer|cdk|aws-cdk|cdktf|cdktf-cli|sam|serverless|sls",
    "ansible(?:-(?!lint$)[a-z-]+)?|kubectl|oc|helm|helmfile|argocd|flux|eksctl|nomad|consul|vault",
    "aws|aws-?cli|gcloud|gsutil|bq|az|azd|azure-cli|doctl|hcloud|linode-cli|oci|ibmcloud|scw",
    "gh|glab|hub|fly|flyctl|vercel|netlify|netlify-cli|wrangler|heroku|railway|firebase|firebase-tools|supabase|neonctl|turso|pscale|stripe",
    "psql|dropdb|createdb|pg_restore|mysql|mysqladmin|mysqlimport|mariadb|mariadb-admin|sqlcmd|cqlsh|clickhouse-client",
    "redis-cli|valkey-cli|mongosh?|mongorestore|mongoimport",
  ].join("|")})(?:@.*)?$`,
  "u",
);
const LOCAL_START: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:terraform|tofu|opentofu|packer)$/u, /^(?:fmt|validate|version)$/u],
  [/^helm$/u, /^lint$/u],
  [/^ansible-test$/u, /^(?:sanity|units)$/u],
];
const ANSIBLE_DRY_RUN = /^(?:--check|-C|--syntax-check|--list-(?:hosts|tasks|tags))$/u;
const STARTER =
  /^(?:run|run-script|exec|source|time|nice|timeout|[\d.]+[smh]?|(?:ba|z|da|k|fi)?sh|pwsh|powershell|python[\d.]*|py|node|bun|deno|tsx|perl|ruby|php|npx|bunx|uvx|dlx|pnx|pnpm|yarn)$/u;
const TESTER =
  /^(?:pytest|vitest|jest|mocha|ava|playwright|cypress|phpunit|pest|ruff|mypy|black|isort|flake8|pylint|eslint|oxlint|prettier|stylelint|biome|ansible-lint|yamllint|shellcheck)(?:@.*)?$/u;
const TEST_RUN =
  /(?:^|\s)(?:(?:go|cargo|dotnet|bun|pnpm|yarn|artisan|manage\.py) test|cargo nextest|(?:npm|pnpm|yarn|bun) (?:.* )?(?:run(?:-script)? \w\S*|test|t) --)$/u;
const SHELL_WORD = /^(?:eval|exec|command|builtin|trap)$/u;
const WRAPPER = /^(?:env|xargs|nohup|setsid|parallel|busybox)$/u;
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
const GIT_UNSAFE = /^(?:--outp|--ext|--textc|--no-ind|--open|--los|--lo?$|-O)/u;

const LOCAL_PACKAGE = /^\.(?:$|[/[])|^[\w.*/-]+\.whl$/u;
const KNOWN_TOOL =
  /^(?:pip|setuptools|wheel|vite|next|astro|webpack|rollup|esbuild|tsup|turbo|nx|react-scripts|jasmine|cspell|publint|pytest(?:-(?:cov|xdist|asyncio|mock|django|timeout|randomly|benchmark|playwright))?|coverage|tox|nox|ruff|mypy|pyright|basedpyright|black|isort|flake8|pylint|bandit|hypothesis|pre-commit|codespell|ansible-lint|yamllint|sqlfluff|shellcheck(?:-py)?|vitest|@vitest\/coverage-(?:v8|istanbul)|jest|mocha|ava|c8|nyc|tsx|tsc|typescript|vue-tsc|svelte-check|eslint|oxlint|prettier|stylelint|knip|markdownlint-cli2?|(?:@biomejs\/)?biome|playwright|@playwright\/test|cypress)(?:\[[\w-]+\])?(?:@(?:latest|~?v?\d[\w.-]*))?(?:[,@]?\s*(?:[=~]=|[<>]=?)\s*v?\d[\w.*-]*)*$/u;
const PACKAGE_OPTION = /^(?:-p|--package|--from|--with|--spec)$/u;
const VALUE_OPTIONS: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:npm|npx)$/u, /^(?:-C|-w|--prefix|--workspace|--cache|--registry|--loglevel|--omit|--include)$/u],
  [/^pnpm$/u, /^(?:-C|-F|--dir|--filter|--reporter|--loglevel|--workspace-concurrency)$/u],
  [/^(?:yarn|bun)$/u, /^--cwd$/u],
  [/^(?:uv|uvx|pipx)$/u, /^(?:-p|--python|--directory|--project|--group|--extra)$/u],
  [
    /^pip(?:env|[\d.]*)$/u,
    /^(?:-\w*[rceftwd]|--requirement|--constraint|--editable|--find-links|--target|--wheel-dir|--dest|--python|--timeout|--retries|--progress-bar|--cache-dir)$/u,
  ],
];
const SCRIPT = /^(?:run|run-script|test|t)$/u;
const SHORT_RUN = /^(?:yarn|bun|pnpm)$/u;
const ACTS_ALONE = /^vercel(?:@.*)?$/u;
const PACKAGE_RUNNER =/^(?:npx|bunx|uvx|dlx|pnx)$/u;
const NODE_PACKAGES = /^(?:npm|pnpm|yarn|bun)$/u;
const PIP = /^pip[\d.]*$/u;
const INSTALL = /^(?:i|in|ins|inst\w*|isnt\w*|isntall|install-\w+|it|cit|a|add|up|update|upgrade|udpate|link|ln|pack)$/iu;
const INSTALLER = /^(?:easy_install|ensurepip)$/u;
const TAKES_GLOBAL = /^(?:npm|pnpm|yarn|bun|deno|dotnet|pip[\d.]*)$/u;
const GLOBAL_TOOLS: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:apt|apt-get|brew|dnf|yum|apk|zypper|choco|winget|scoop|snap|port|gem|conda|mamba)$/u, /^(?:install|add|upgrade|update|remove)$/iu],
  [/^pacman$/u, /^-/u],
  [PIP, /^--(?:user|system|break-system-packages)(?:=(?!false$).*)?$/u],
  [/^cargo$/u, /^install$/iu],
  [/^go$/u, /^install$/iu],
  [/^pipx$/u, /^(?:install\S*|inject|upgrade\S*|runpip|ensurepath)$/iu],
];
const FETCHERS: readonly (readonly [RegExp, RegExp])[] = [
  [NODE_PACKAGES, /^(?:--yes|-y)(?:=|$)/iu],
  [/^(?:uv|poetry|pdm|pixi|rye|bundle|cargo)$/u, /^add$/iu],
  [/^go$/u, /^(?:get|-mod=mod)$|@/iu],
  [/^composer$/u, /^(?:require|req|r|global|create-project)$/iu],
  [/^dotnet$/u, /^(?:add|install|update)$/iu],
  [/^deno$/u, /^(?:(?:add|install)$|npm:|jsr:|https?:)/iu],
  [/^mvnw?$/u, /^(?!org\.apache\.maven\.plugins:(?!maven-(?:release|deploy|scm|dependency)-))[^:=]+:[^:]+:|^dependency:get$/u],
];

const isProblem = (found: readonly (readonly string[])[] | Problem): found is Problem => typeof found[0] === "string";
const isOption = (word: string) => word.startsWith("-");
const bare = (word: string) => word.replace(/\.(?:phar|exe|cmd|bat|__main__)$/iu, "").toLowerCase();
const programOf = (word: string) => bare(word.replace(/^.*\//u, ""));
const attachedModule = (word: string) => {
  const module = /^-\w*?m((?:pip[\d.]*|pipx|uv|easy_install|ensurepip)(?:\.__main__)?)$/iu.exec(word)?.[1];
  return module === undefined ? [word] : ["-m", module];
};

const isUnknown = (name: string) => !LOCAL_PACKAGE.test(name) && !KNOWN_TOOL.test(name);

function unknownPackage(names: string): string | undefined {
  return names.split(/,(?=[\w@.])/u).find(isUnknown);
}

function startsOf(words: readonly string[]): readonly boolean[] {
  let starts = true;
  return words.map((word, at) => {
    const previous = words[at - 1] ?? "";
    if (isOption(word) || ASSIGNMENT.test(word) || (previous.startsWith("--") && PACKAGE_OPTION.test(previous))) {
      return false;
    }
    const isStart = starts;
    starts = STARTER.test(programOf(word));
    return isStart;
  });
}

function withoutTestArguments(words: readonly string[]): readonly string[] {
  const starts = startsOf(words);
  const programs = words.map(programOf);
  const end = programs.findIndex(
    (program, at) =>
      (starts[at] === true && TESTER.test(program) && !PACKAGE_OPTION.test(words[at - 1] ?? "")) ||
      TEST_RUN.test(programs.slice(0, at + 1).join(" ")),
  );
  return end < 0 ? words : words.slice(0, end + 1);
}

function withoutValues(program: string, args: readonly string[]): readonly string[] {
  const option = VALUE_OPTIONS.find(([tool]) => tool.test(program))?.[1];
  return option === undefined ? args : args.filter((word, at) => !option.test(word) && !option.test(args[at - 1] ?? ""));
}

function namedPackage(options: readonly string[]): string | undefined {
  return options
    .flatMap((word, at) => {
      const [option = "", value] = word.split("=", 2);
      return PACKAGE_OPTION.test(option) ? [value ?? options[at + 1] ?? ""] : [];
    })
    .map(unknownPackage)
    .find((name) => name !== undefined);
}

function commandOf(args: readonly string[]): string {
  return args.find((word, at) => !isOption(word) && args[at - 1] !== "--package") ?? "";
}

function fromRunner(args: readonly string[]): string | undefined {
  const start = args.findIndex((word, at) => !isOption(word) && !PACKAGE_OPTION.test(args[at - 1] ?? ""));
  const options = start < 0 ? args : args.slice(0, start);
  if (options.some((word) => /^--no(?:-install)?$/u.test(word))) {
    return undefined;
  }
  return namedPackage(options) ?? args.slice(options.length, options.length + 1).find(isUnknown);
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
  return start < 0 ? undefined : args.slice(start + 1).find((word) => !isOption(word) && isUnknown(word));
}

function fromNode(args: readonly string[], program: string): string | undefined {
  const words = args.filter((word) => !isOption(word));
  if (SCRIPT.test(commandOf(args))) {
    return undefined;
  }
  const runs = /^(?:npm|bun)$/u.test(program) ? /^(?:exec|x)$/iu : /^(?:dlx|pnx)$/u;
  const runner = args.findIndex((word) => runs.test(word));
  const install = words.findIndex((word) => INSTALL.test(word));
  return (
    words.find((word) => /^(?:create|init|global)$/iu.test(word)) ??
    (install < 0 ? undefined : words.slice(install + 1).find(isUnknown)) ??
    (runner < 0 ? undefined : (namedPackage(args.slice(0, runner)) ?? fromRunner(args.slice(runner + 1))))
  );
}

const NAMED_PACKAGES: readonly (readonly [RegExp, (args: readonly string[], program: string) => string | undefined])[] = [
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

function packageProblem(program: string, written: readonly string[]): Problem | null {
  const args = withoutValues(program, written);
  const isGlobal = (word: string) => GLOBAL_OPTION.test(word) || (NODE_PACKAGES.test(program) && JOINED_GLOBAL_OPTION.test(word));
  const everywhere = TAKES_GLOBAL.test(program) && !SCRIPT.test(commandOf(args)) ? args.find(isGlobal) : undefined;
  if (everywhere !== undefined) {
    return ["global", everywhere];
  }
  const named = args.filter((word) => !isOption(word));
  const linked = NODE_PACKAGES.test(program) && named.length === 1 && /^(?:link|ln)$/iu.test(named[0] ?? "") ? named[0] : undefined;
  const installed = matching(GLOBAL_TOOLS, program, args) ?? linked;
  if (installed !== undefined) {
    return ["global", `${program} ${installed}`];
  }
  const word = INSTALLER.test(program)
    ? program
    : (matching(FETCHERS, program, args) ?? NAMED_PACKAGES.find(([tool]) => tool.test(program))?.[1](args, program));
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
    if (isScript || /^-File$/iu.test(word) || (PYTHON.test(program) && /^-\w*m$/u.test(word))) {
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
    ["global", GLOBAL_SETTING.test(word)],
  ];
  const kind = rules.find(([, applies]) => applies)?.[0];
  return kind === undefined ? null : [kind, word];
}

function isOutwardProgram(word: string): boolean {
  const name = word.replace(/^.*\//u, "");
  return OUTWARD_PROGRAM.test(name) || OUTWARD_PROGRAM.test(name.replace(CAMEL_BORDER, "$&-"));
}

function outwardProblem(words: readonly string[], starts: readonly boolean[]): Problem | null {
  const found = words.find((word, at) => {
    const step = word.replace(/^:.*:/u, "");
    const isOutward = OUTWARD.some((pattern) => pattern.test(step)) || (starts[at] === true && isOutwardProgram(word));
    return isOutward && !NOT_OUTWARD.some((pattern) => pattern.test(`${words[at - 1] ?? ""} ${word}`));
  });
  return found === undefined ? null : ["outward", found];
}

function isLocalUse(program: string, args: readonly string[]): boolean {
  if (args.length === 1 && /^--(?:version|help)$/u.test(args[0] ?? "")) {
    return true;
  }
  if (program === "ansible-playbook") {
    return args.some((word) => ANSIBLE_DRY_RUN.test(word));
  }
  const first = args.find((word) => !word.startsWith("-chdir=")) ?? "";
  return LOCAL_START.some(([tool, command]) => tool.test(program) && command.test(first));
}

function isScriptName(words: readonly string[], at: number): boolean {
  return words.slice(0, at).some((word, before) => {
    const program = programOf(word);
    const args = withoutValues(program, words.slice(before + 1));
    const isRun = /^run(?:-script)?$/u.test(commandOf(args));
    if (isRun && /^p?npm$/u.test(program)) {
      return true;
    }
    const named = args.filter((arg) => !isOption(arg)).slice(isRun ? 1 : 0);
    const [script = ""] = named;
    return SHORT_RUN.test(program) && named.length === 1 && args.at(-1) === script && !ACTS_ALONE.test(programOf(script));
  });
}

function remoteTool(words: readonly string[]): string | undefined {
  const starts = startsOf(words);
  return words.find((word, at) => {
    const program = programOf(word);
    return starts[at] === true && REMOTE_TOOL.test(program) && !isScriptName(words, at) && !isLocalUse(program, words.slice(at + 1));
  });
}

function remoteProblem(words: readonly string[], starts: readonly boolean[]): Problem | null {
  const found = words
    .flatMap((word, at) => (starts[at] === true && !isScriptName(words, at) ? [[word, ...withoutValues(programOf(word), words.slice(at + 1))]] : []))
    .map(remoteTool)
    .find((tool) => tool !== undefined);
  return found === undefined ? null : ["remote", found];
}

function wrapperProblem(words: readonly string[], starts: readonly boolean[]): Problem | null {
  const first = words.find((word) => !ASSIGNMENT.test(word)) ?? "";
  if (SHELL_WORD.test(first)) {
    return ["inline", first];
  }
  const wrapper = words.find((word, at) => starts[at] === true && WRAPPER.test(programOf(word)));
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
  const usesContainer = /^(?:docker|podman)$/u.test(written[0] ?? "");
  const outside = written.find((word, at) => {
    const path = word.replace(LOCAL_URL, "");
    return (OUTSIDE.test(path) || HIDDEN_PATH.test(path)) && !(usesContainer && CONTAINER_PATH.test(`${written[at - 1] ?? ""} ${word}`));
  });
  if (outside !== undefined) {
    return ["path", outside];
  }
  if (written[0] === "cd") {
    return written.length === 2 && !isOption(written[1] ?? "") ? null : ["path", written.join(" ")];
  }
  const words = withoutTestArguments(written.flatMap(attachedModule));
  const starts = startsOf(words);
  const found =
    [...written.map(valueProblem), ...written.map(wordProblem)].find((problem) => problem !== null) ??
    wrapperProblem(words, starts) ??
    remoteProblem(words, starts) ??
    outwardProblem(words, starts);
  if (found !== null) {
    return found;
  }
  for (const [at, word] of words.entries()) {
    if (word.includes("/") && starts[at] !== true) {
      continue;
    }
    const args = words.slice(at + 1);
    const program = programOf(word);
    const problem =
      inlineProblem(program, args) ??
      packageProblem(program, args) ??
      removeProblem(program, args) ??
      (program === "git" ? gitProblem(args) : null);
    if (problem !== null) {
      return problem;
    }
  }
  return null;
}

export function checkProblem(check: string, name = "check"): string | null {
  const parts = partsOf(check);
  const problem = isProblem(parts) ? parts : parts.map(partProblem).find((found) => found !== null);
  return problem ? `The ${name} needs approval because "${problem[1]}" ${REASONS[problem[0]]}` : null;
}

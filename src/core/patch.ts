import { redact } from "./redact.ts";

export const PAGE_SIZE = 20_000;
const BINARY = /\n(?:GIT binary patch\n[\s\S]*|Binary files [^\n]* differ\n)$/u;
const HUNK = "\n@@ ";
const SECTION = /(?<=\n)(?=diff --git )/u;
const TWO_NAMES = /^[RC]/u;
const CONTROL = /\p{Cc}/u;
const LOCK_FILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|packages\.lock\.json|pnpm-lock\.ya?ml|go\.sum|bun\.lockb|gradle\.lockfile|[^/]+\.lock)$/iu;
const GENERATED = /(?:^|\/)(?:node_modules|vendor|dist|__generated__)\/|\.(?:min\.(?:js|mjs|css)|map|generated\.\w+|g\.(?:cs|dart)|pb\.go)$|_pb2(?:_grpc)?\.py$/iu;

export interface Page {
  readonly text: string;
  readonly next: number | null;
}

interface ChangedFile {
  readonly status: string;
  readonly names: readonly string[];
  readonly patch: string;
}

function filesOf(listed: string, patch: string): readonly ChangedFile[] {
  const words = listed.split("\0").filter((word) => word !== "");
  const sections = patch.split(SECTION).filter((section) => section !== "");
  const files: ChangedFile[] = [];
  let word = 0;
  let section = 0;
  while (word < words.length) {
    const status = words[word]?.slice(0, 1) ?? "";
    const names = words.slice(word + 1, word + (TWO_NAMES.test(status) ? 3 : 2));
    const parts = status === "T" ? 2 : 1;
    files.push({ status, names, patch: sections.slice(section, section + parts).join("") });
    word += names.length + 1;
    section += parts;
  }
  if (section !== sections.length) {
    throw new Error("the list of files does not match the patch");
  }
  return files;
}

function countsOf(patch: string): string {
  if (patch.split(SECTION).some((section) => BINARY.test(section))) {
    return "binary";
  }
  let added = 0;
  let removed = 0;
  for (const section of patch.split(SECTION)) {
    const start = section.indexOf(HUNK);
    const lines = start < 0 ? [] : section.slice(start).split("\n");
    added += lines.filter((line) => line.startsWith("+")).length;
    removed += lines.filter((line) => line.startsWith("-")).length;
  }
  return `+${added} -${removed}`;
}

function withoutBinary(patch: string): string {
  return patch
    .split(SECTION)
    .map((section) => section.replace(BINARY, "\nThe binary content is not shown.\n"))
    .join("");
}

/** The diffstat and the patch of a whole change, or of one of its files. Gives null for a file that is not part of it. */
export function changeText(listed: string, patch: string, file: string, env: Readonly<Record<string, string | undefined>>): string | null {
  const all = filesOf(listed, patch);
  const files = file === "" ? all : all.filter(({ names }) => names.includes(file));
  if (file !== "" && files.length === 0) {
    return null;
  }
  const shown: string[] = [];
  let left = 0;
  const lines = files.map(({ status, names, patch: raw }) => {
    const name = names.at(-1) ?? "";
    const label = redact(names.map((item) => (CONTROL.test(item) ? JSON.stringify(item) : item)).join(" => "), env);
    const line = `${status} ${label} | ${countsOf(raw)}`;
    if (file === "" && (LOCK_FILE.test(name) || GENERATED.test(name))) {
      left += 1;
      return `${line} (generated or lock file, not shown)`;
    }
    const plain = withoutBinary(raw);
    const safe = redact(plain, env);
    shown.push(safe);
    return safe === plain ? line : `${line} (parts that look like secrets are hidden)`;
  });
  const note = left === 0 ? "" : ` To read one that is not shown (${left}), call read_change with file set to its name.`;
  return [`Changed files: ${files.length}.${note}`, ...lines, "", shown.join("")].join("\n");
}

/** Cuts after a whole line, or inside a line only when that line alone is longer than a page. */
export function pageOf(text: string, offset: number): Page {
  const most = text.slice(offset, offset + PAGE_SIZE);
  if (offset + most.length >= text.length) {
    return { text: most, next: null };
  }
  const line = most.lastIndexOf("\n") + 1;
  const whole = /[\uD800-\uDBFF]$/.test(most) ? most.length - 1 : most.length;
  const end = line === 0 ? whole : line;
  return { text: most.slice(0, end), next: offset + end };
}

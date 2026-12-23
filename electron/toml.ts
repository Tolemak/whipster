export type KeyPath = readonly string[];

const ESCAPE = String.raw`\\(?:[btnfre"\\]|x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8})`;
const BLANK = /[ \t]*/uy;
const GAP = /(?:[ \t]|\r?\n|#[^\r\n]*)*/uy;
const LINE_END = /[ \t]*(?:#[^\r\n]*)?(?:\r?\n|$)/uy;
const BARE_KEY = /[A-Za-z\d_-]+/uy;
const BASIC = new RegExp(String.raw`"(?:[^"\\\p{Cc}]|\t|${ESCAPE})*"`, "uy");
const LITERAL = /'(?:[^'\p{Cc}]|\t)*'/uy;
const LONG_BASIC = new RegExp(String.raw`"""(?:[^"\\]|${ESCAPE}|\\[ \t]*\r?\n|"{1,2}(?!"))*"{3,5}`, "uy");
const LONG_LITERAL = /'''(?:[^']|'{1,2}(?!'))*'{3,5}/uy;
const TIME = String.raw`\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?`;
const DATE = String.raw`\d{4}-\d{2}-\d{2}(?:[Tt ]${TIME}(?:[Zz]|[+-]\d{2}:\d{2})?)?`;
const NUMBER = String.raw`0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|[+-]?(?:inf|nan|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)`;
const SCALAR = new RegExp(String.raw`(?:true|false|${DATE}|${TIME}|${NUMBER})(?![\w.:+-])`, "uy");
const DOT = /\./uy;
const EQUALS = /=[ \t]*/uy;
const COMMA = /,/uy;
const HEADER = /\[\[?/uy;
const HEADER_END = /\]/uy;
const LIST_HEADER_END = /\]\]/uy;
const ARRAY = /\[/uy;
const ARRAY_END = /\]/uy;
const TABLE = /\{/uy;
const TABLE_END = /\}/uy;
const ESCAPED = /\\(?:x(.{2})|u(.{4})|U(.{8})|(.))/gu;
const CHARACTERS: Readonly<Record<string, string>> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\u001B" };

function unescaped(text: string): string {
  return text.replace(ESCAPED, (_match, x?: string, u?: string, long?: string, plain = "") => {
    const code = x ?? u ?? long;
    return code === undefined ? (CHARACTERS[plain] ?? plain) : String.fromCodePoint(Number.parseInt(code, 16));
  });
}

export function tomlPaths(source: string): readonly KeyPath[] {
  const text = source.replace(/^\uFEFF/u, "");
  const paths: KeyPath[] = [];
  let at = 0;

  const take = (pattern: RegExp): string | null => {
    pattern.lastIndex = at;
    const found = pattern.exec(text)?.[0] ?? null;
    at += found?.length ?? 0;
    return found;
  };
  const need = (pattern: RegExp): string => {
    const found = take(pattern);
    if (found === null) {
      throw new Error(`line ${text.slice(0, at).split("\n").length} is not valid TOML`);
    }
    return found;
  };
  const readPart = () => take(BARE_KEY) ?? take(LITERAL)?.slice(1, -1) ?? unescaped(need(BASIC).slice(1, -1));
  const readKey = (): KeyPath => {
    const parts: string[] = [];
    do {
      take(BLANK);
      parts.push(readPart());
      take(BLANK);
    } while (take(DOT) !== null);
    return parts;
  };
  const readItems = (end: RegExp, readItem: () => void) => {
    take(GAP);
    while (take(end) === null) {
      readItem();
      take(GAP);
      if (take(COMMA) === null) {
        need(end);
        return;
      }
      take(GAP);
    }
  };
  const readValue = (path: KeyPath | null): void => {
    if (take(ARRAY) !== null) {
      readItems(ARRAY_END, () => readValue(null));
    } else if (take(TABLE) !== null) {
      readItems(TABLE_END, () => readPair(path));
    } else if ([LONG_BASIC, LONG_LITERAL, BASIC, LITERAL].every((pattern) => take(pattern) === null)) {
      need(SCALAR);
    }
  };
  const readPair = (table: KeyPath | null): void => {
    const key = readKey();
    need(EQUALS);
    const path = table === null ? null : [...table, ...key];
    if (path !== null) {
      paths.push(path);
    }
    readValue(path);
  };

  let table: KeyPath = [];
  take(GAP);
  while (at < text.length) {
    const header = take(HEADER);
    if (header === null) {
      readPair(table);
    } else {
      table = readKey();
      paths.push(table);
      need(header === "[" ? HEADER_END : LIST_HEADER_END);
    }
    need(LINE_END);
    take(GAP);
  }
  return paths;
}

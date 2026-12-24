const HIDDEN = "***";
const SHORTEST = 6;
const SECRET_NAME =
  /TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CONNECTION_?STRING|DATABASE_URL|(?:^|_)(?:KEY|PAT|PASS|PWD|AUTH|DSN)(?:$|_)/iu;
const PLACE_NAME = /(?:_(?:SOCK|PATH|FILE|DIR|URL_PATH)|^(?:OLD)?PWD)$/iu;
const SHAPES: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gu, HIDDEN],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/gu, HIDDEN],
  [/\bgithub_pat_\w{20,}/gu, HIDDEN],
  [/\bglpat-[\w-]{20,}/gu, HIDDEN],
  [/\bsk-[\w-]{20,}/gu, HIDDEN],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/gu, HIDDEN],
  [/\bAIza[\w-]{30,}/gu, HIDDEN],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/gu, HIDDEN],
  [/\bnpm_[A-Za-z0-9]{30,}/gu, HIDDEN],
  [/(?<![\w-])((?:(?!\beyJ)[\w-])*)\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/gu, `$1${HIDDEN}`],
  [/\b(Bearer|Basic)(\s+)[\w.~+/=-]{12,}/giu, `$1$2${HIDDEN}`],
  [/([a-z0-9+.-]:\/\/)[^\s/@'"]+@/giu, `$1${HIDDEN}@`],
  [
    /((?:token|secret|password|passwd|api[_-]?key|access[_-]?key|private[_-]?key)\\*["']?\s*[=:]\s*(\\*)(["']))(?:(?!(?<!\\)\2\3)[^\r\n]){6,}/giu,
    `$1${HIDDEN}`,
  ],
  [
    /((?:token|secret|password|passwd|api[_-]?key|access[_-]?key|private[_-]?key)\\*["']?\s*[=:]\s*["']?)(?!\*{3})[^\s"',;&]{6,}/giu,
    `$1${HIDDEN}`,
  ],
];

function secretsIn(env: Readonly<Record<string, string | undefined>>): readonly string[] {
  return Object.entries(env)
    .filter(([name]) => SECRET_NAME.test(name) && !PLACE_NAME.test(name))
    .flatMap(([, value = ""]) => value.split("\n").concat(value))
    .map((value) => value.trim())
    .flatMap((value) => (value.length < SHORTEST ? [] : [value, JSON.stringify(value).slice(1, -1)]))
    .toSorted((a, b) => b.length - a.length);
}

export function redact(text: string, env: Readonly<Record<string, string | undefined>> = {}): string {
  const known = secretsIn(env).reduce((left, secret) => left.replaceAll(secret, HIDDEN), text);
  return SHAPES.reduce((left, [shape, replacement]) => left.replace(shape, replacement), known);
}

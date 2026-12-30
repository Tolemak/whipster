import { stripVTControlCharacters } from "node:util";
import type { StopReason } from "../src/core/history.ts";

const LIMIT_WORDS =
  /(?<![\w./\\-])(?:(?:rate|usage)[ _-]?limit(?:s|ed|[ _-](?:error|exceeded|reached))?|hit your limit|quota exceeded|too many requests)(?![\w/\\-]|\.\w)/iu;
const NO_PERMISSION = /permission required/iu;
const ERROR_LINE = /^(?:\S*\d:\d\d\S* +)?\[?(?:[a-z]+ )?(?:error|fatal)\b/iu;
const STATEMENT = /^(?:you(?:['’]ve| have)? (?:(?:hit|reached) your )?)?$/iu;
const AFTER_THE_ERROR = /^(?:tokens used\b.*|[\d\s.,]+|warning:.*)$/iu;

/** Reads the reason from text that is the agent's own message about its end, such as its structured result. */
export function statedReason(text: string): StopReason | null {
  if (NO_PERMISSION.test(text)) {
    return "permission";
  }
  return LIMIT_WORDS.test(text) ? "limit" : null;
}

/** Reads the reason from the standard error of a failed agent. Tools print there too, so only its last line counts, and only when it reads like an error of the agent. */
export function stderrReason(stderr: string): StopReason | null {
  const lines = stripVTControlCharacters(stderr).split("\n").map((line) => line.trim());
  const last = lines.findLast((line) => line !== "" && !AFTER_THE_ERROR.test(line)) ?? "";
  const at = (LIMIT_WORDS.exec(last) ?? NO_PERMISSION.exec(last))?.index ?? 0;
  return ERROR_LINE.test(last) || STATEMENT.test(last.slice(0, at)) ? statedReason(last) : null;
}

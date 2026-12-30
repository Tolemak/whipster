import { stripVTControlCharacters } from "node:util";
import type { StopReason } from "../src/core/history.ts";

const LIMIT_WORDS =
  /(?<![\w./\\-])(?:(?:rate|usage)[ _-]?limit(?:s|ed|[ _-](?:error|exceeded|reached))?|hit your limit|quota exceeded|too many requests)(?![\w/\\-]|\.\w)/iu;
const NEAR = /\b(?:near(?:s|ing|ly)?|approach(?:es|ing)?|close to|almost|[1-9]?\d(?:\.\d+)? ?%)(?!\w)/iu;
const SENTENCE_END = /\n|[.!;]\s/u;
const STATUS_429 =
  /^(?:(?:api )?error:? +)?(?:(?:http(?:\/\d(?:\.\d)?)?|status(?:[ _]code)?)[ :=]+429|429(?=[ :-]+[a-z]))(?:[ :-]+(?:too many requests|(?:rate|usage) limit (?:exceeded|reached)|quota exceeded))?[.!]?$/iu;
const NO_PERMISSION = /permission required/iu;
const ERROR_LINE = /^(?:\S*\d:\d\d\S* +)?\[?(?:[a-z]+ )?(?:error|fatal)\b/iu;
const STATEMENT = /^(?:you(?:['’]ve| have)? (?:(?:hit|reached) your )?)?$/iu;
const AFTER_THE_ERROR = /^(?:tokens used\b.*|[\d\s.,]+|warning:.*)$/iu;

/** Reads the reason from text that is the agent's own message about its end, such as its structured result. A warning that a limit is near is not a reached limit. */
export function statedReason(text: string): StopReason | null {
  if (NO_PERMISSION.test(text)) {
    return "permission";
  }
  return text.split(SENTENCE_END).some((part) => LIMIT_WORDS.test(part) && !NEAR.test(part)) ? "limit" : null;
}

function lastLine(output: string): string {
  const lines = stripVTControlCharacters(output).split("\n").map((line) => line.trim());
  return lines.findLast((line) => line !== "" && !AFTER_THE_ERROR.test(line)) ?? "";
}

/** Tells whether the output holds more than warnings and token counts. An earlier warning then does not explain the failure. */
export const hasError = (output: string): boolean => lastLine(output) !== "";

/** Reads the reason from the standard error of a failed agent. Tools print there too, so only its last line counts, and only when it reads like an error of the agent. */
export function stderrReason(stderr: string): StopReason | null {
  const last = lastLine(stderr);
  if (STATUS_429.test(last)) {
    return "limit";
  }
  const at = (LIMIT_WORDS.exec(last) ?? NO_PERMISSION.exec(last))?.index ?? 0;
  return ERROR_LINE.test(last) || STATEMENT.test(last.slice(0, at)) ? statedReason(last) : null;
}

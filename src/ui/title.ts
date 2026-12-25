import { TITLE_LIMIT, type RouterTask } from "../core/ledger.ts";

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

export function titleOf({ title = "", brief, text }: Pick<RouterTask, "title" | "brief" | "text">): string {
  if (title !== "") {
    return title;
  }
  const body = (brief || text).trim().replace(/^(?:goal|cel):\s*/iu, "");
  const [first] = sentences.segment(body);
  const sentence = first?.segment.trim() ?? "";
  return sentence.length > TITLE_LIMIT ? `${sentence.slice(0, TITLE_LIMIT - 1).trimEnd()}…` : sentence;
}

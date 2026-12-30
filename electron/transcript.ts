import { statSync } from "node:fs";
import type { Written } from "../src/core/types.ts";

/** A transcript that is missing or cannot be read gives nothing, so it never stops the check of the other sessions. */
export function writtenAt(path: string): Written | undefined {
  try {
    const { size, mtimeMs } = statSync(path);
    return { size, at: mtimeMs };
  } catch {
    return undefined;
  }
}

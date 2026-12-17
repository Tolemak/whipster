import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const makeHome = (name: string): string => mkdtempSync(join(tmpdir(), `whipster-${name}-`));

export const removeHome = (home: string): Promise<void> => rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });

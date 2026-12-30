import { appendFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { normalize } from "../src/core/normalize.ts";
import { parseSettings } from "../src/core/settings.ts";
import { Supervisor } from "../src/core/supervisor.ts";
import { makeHome, removeHome } from "./test-home.ts";
import { writtenAt } from "./transcript.ts";

const MINUTE = 60_000;
const START = Date.UTC(2026, 0, 1);
const UNREADABLE = "bad\0path";
let home: string;
let log: string;

function touch(at: number): void {
  utimesSync(log, at / 1000, at / 1000);
}

beforeEach(() => {
  home = makeHome("transcript");
  log = join(home, "log.jsonl");
  writeFileSync(log, "one\n");
  touch(START);
});

afterEach(() => removeHome(home));

it("reads the size and the time of a transcript", () => {
  expect(writtenAt(log)).toEqual({ size: 4, at: START });
  appendFileSync(log, "two\n");
  touch(START + MINUTE);
  expect(writtenAt(log)).toEqual({ size: 8, at: START + MINUTE });
});

it("knows nothing about a transcript that is missing or cannot be read", () => {
  rmSync(log);
  expect(writtenAt(log)).toBeUndefined();
  expect(writtenAt(UNREADABLE)).toBeUndefined();
});

it("refreshes the other sessions when one transcript cannot be read", async () => {
  const settings = parseSettings({});
  let now = START;
  const supervisor = new Supervisor({ settings: () => settings, onChange: () => undefined, onCount: () => undefined, now: () => now, waitMs: 50 });
  const begin = async (id: string, path: string) => {
    const event = normalize("claude", "claude-desktop", { hook_event_name: "UserPromptSubmit", session_id: id, cwd: home, transcript_path: path });
    if (event === null) {
      throw new Error("event not recognised");
    }
    await supervisor.handle(event);
  };
  await begin("broken", UNREADABLE);
  await begin("good", log);
  for (let passed = 0; passed < 12; passed += 1) {
    now += MINUTE;
    supervisor.refresh(writtenAt);
  }
  const quiet = supervisor.snapshot().sessions.map(({ id, quietMinutes }) => [id, quietMinutes]);
  expect(Object.fromEntries(quiet)).toEqual({ "claude-desktop:broken": 12, "claude-desktop:good": 12 });
});

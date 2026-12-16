import { describe, expect, it } from "vitest";
import { briefOf, defaultCommand, ownCommand, parseRunners, retryOf, type Job } from "./runners.ts";

const job: Job = { id: "1", client: "codex", cwd: "C:/shop", text: "Fix the cart", check: "npm test", place: "", notes: "", judges: false };

describe("runners", () => {
  it("lets an agent change files only when there is a check", () => {
    expect(defaultCommand(job, "b.md")).toContain("workspace-write");
    expect(defaultCommand({ ...job, check: "" }, "b.md")).toContain("read-only");
    expect(defaultCommand({ ...job, client: "grok" }, "b.md")).toMatch(/--prompt-file "b\.md"$/u);
    expect(briefOf(job)).toContain("npm test");
    expect(briefOf({ ...job, check: "" })).toContain("Do not change any files");
    expect(retryOf(job, "1 failed")).toContain("1 failed");
  });

  it("fills in the user's own command word by word", () => {
    const { codex, grok } = parseRunners({
      codex: { read: ["tool", "ask", "{folder}"], edit: ["tool", "{folder}", "{run}", "{brief}", "{check}"], report: ["file"] },
      grok: { read: ["x"] },
    });
    expect(grok).toBeUndefined();
    expect(codex && ownCommand(codex, job, "b.md", "r1")).toEqual(["tool", "C:/shop", "r1", "b.md", "npm test"]);
    expect(codex && ownCommand(codex, { ...job, check: "" }, "b.md", "r1")).toEqual(["tool", "ask", "C:/shop"]);
  });
});

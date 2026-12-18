import { describe, expect, it } from "vitest";
import { briefOf, defaultCommand, modeOf, ownCommand, ownRunner, parseRunners, retryOf, type Job } from "./runners.ts";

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

  it("gives a run task a shell and the network but no changes outside its output", () => {
    const run = { ...job, check: "", output: "C:/shop/var/out" };
    expect([modeOf(job), modeOf(run), modeOf({ check: "", output: "" })]).toEqual(["edit", "run", "read"]);
    expect(defaultCommand(run, "b.md")).toContain("network_access=true");
    expect(defaultCommand({ ...run, client: "claude" }, "b.md")).toContain("Bash");
    expect(briefOf(run)).toContain("Write files only in C:/shop/var/out");
    expect(briefOf({ ...job, share: ["var"] })).toContain("linked from the project");
    expect(briefOf({ ...run, share: ["var"] })).not.toContain("linked");
  });

  it("falls back to the built-in run command when the user's own has none", () => {
    const runners = parseRunners({ codex: { read: ["r"], edit: ["e"] }, grok: { read: ["r"], run: ["go", "{output}"], edit: ["e"] } });
    const run = { ...job, check: "", output: "var/out" };
    expect(ownRunner(runners, run)).toBeUndefined();
    expect(ownRunner(runners, job)).toBe(runners.codex);
    const grok = ownRunner(runners, { ...run, client: "grok" });
    expect(grok && ownCommand(grok, run, "b.md", "r1")).toEqual(["go", "var/out"]);
  });
});

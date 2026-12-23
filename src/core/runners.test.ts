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

  it("passes the model and effort in each tool's own flags", () => {
    const tuned = { ...job, model: "gpt-big", effort: "high" };
    expect(defaultCommand(tuned, "b.md")).toMatch(/^codex exec -m "gpt-big" -c model_reasoning_effort=high --skip-git-repo-check .* -$/u);
    expect(defaultCommand({ ...tuned, client: "claude" }, "b.md")).toMatch(/^claude --model "gpt-big" --effort high -p /u);
    expect(defaultCommand({ ...tuned, client: "grok" }, "b.md")).toMatch(/^grok -m "gpt-big" --effort high --sandbox .*"b\.md"$/u);
    expect(defaultCommand({ ...tuned, client: "opencode" }, "b.md")).toBe('opencode run --model "gpt-big" --agent build');
    expect(defaultCommand({ ...job, effort: "low" }, "b.md")).toMatch(/^codex exec -c model_reasoning_effort=low --skip/u);
    expect(defaultCommand(job, "b.md")).toMatch(/^codex exec --skip/u);
  });

  it("keeps the selected model and output permissions when Grok resumes a run", () => {
    const command = defaultCommand({ ...job, client: "grok", check: "", output: "var/out", model: "grok-fast", effort: "low" }, "b.md", "cart-2");
    expect(command).toContain('grok -m "grok-fast" --effort low --sandbox workspace');
    expect(command).toContain("--allow Write --allow Edit --allow WebFetch");
    expect(command).toMatch(/--output-format streaming-json --max-turns 40 -r cart-2 --prompt-file "b\.md"$/u);
  });

  it("allows the bridge tools only to a Claude run with a token, and widens nothing else", () => {
    const tools = "mcp__whipster__list_agents,mcp__whipster__send_task,mcp__whipster__wait_for_result,mcp__whipster__decide_change";
    const claude: Job = { ...job, client: "claude", check: "" };
    const run = { ...claude, output: "var/out" };
    for (const each of [claude, { ...claude, check: "npm test" }, run]) {
      expect(defaultCommand(each, "b.md")).not.toContain("mcp__");
    }
    expect(defaultCommand({ ...claude, token: "t" }, "b.md")).toBe(`claude -p --output-format json --tools Read,Glob,Grep --allowedTools ${tools} --max-turns 80`);
    expect(defaultCommand({ ...run, token: "t" }, "b.md")).toContain(`--allowedTools Bash,Write,Edit,WebFetch,WebSearch,${tools} --max-turns`);
    for (const client of ["codex", "grok", "opencode"] as const) {
      expect(defaultCommand({ ...job, client, token: "t" }, "b.md")).toBe(defaultCommand({ ...job, client }, "b.md"));
    }
  });

  it("tells only a delegating agent how to lead its task", () => {
    const text = briefOf({ ...job, token: "t" });
    expect(text).toContain("You lead this task");
    expect(text).toContain("wait_for_result");
    expect(text).toContain("uncommitted");
    expect(briefOf(job)).not.toContain("You lead this task");
    expect(retryOf({ ...job, token: "t" }, "failed")).toContain("You lead this task");
  });

  it("tells an agent without a token to do the whole task itself", () => {
    const alone = "Do the whole task yourself; the Whipster tools are not available in this run.";
    expect(briefOf(job)).toContain(alone);
    expect(briefOf({ ...job, check: "" })).toContain(alone);
    expect(retryOf(job, "failed")).toContain(alone);
    expect(briefOf({ ...job, token: "t" })).not.toContain(alone);
  });

  it("fills in the user's own command word by word", () => {
    const { codex, grok } = parseRunners({
      codex: { read: ["tool", "ask", "{folder}"], edit: ["tool", "{folder}", "{run}", "{brief}", "{check}"], report: ["file"] },
      grok: { read: ["x"] },
    });
    expect(grok).toBeUndefined();
    expect(codex && ownCommand(codex, job, "b.md", "r1")).toEqual(["tool", "C:/shop", "r1", "b.md", "npm test"]);
    expect(codex && ownCommand(codex, { ...job, check: "" }, "b.md", "r1")).toEqual(["tool", "ask", "C:/shop"]);
    const [tuned] = Object.values(parseRunners({ claude: { read: ["c", "--model", "{model}", "--effort", "{effort}", "{brief}"], edit: ["c"] } }));
    expect(tuned && ownCommand(tuned, { ...job, check: "", model: "opus" }, "b.md", "r1")).toEqual(["c", "--model", "opus", "b.md"]);
    expect(tuned && ownCommand(tuned, { ...job, check: "", effort: "low" }, "b.md", "r1")).toEqual(["c", "--effort", "low", "b.md"]);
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

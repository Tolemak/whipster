import { describe, expect, it } from "vitest";
import { briefOf, commandsIn, defaultCommand, modeOf, ownCommand, ownRunner, parseRunners, retryOf, type Job } from "./runners.ts";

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
    const tools = "mcp__whipster__list_agents,mcp__whipster__send_task,mcp__whipster__wait_for_result,mcp__whipster__read_change,mcp__whipster__decide_change";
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

  describe("commands of the check", () => {
    const claude: Job = { ...job, client: "claude" };
    const edit = "claude -p --output-format json --permission-mode acceptEdits";

    it.each([
      ["npm test", "Bash(npm test)"],
      ["npm ci && npm run lint&&npm test", "Bash(npm ci),Bash(npm run lint),Bash(npm test)"],
      ["npm test && npm test", "Bash(npm test)"],
      ['npm ci && node "my check.mjs"', String.raw`Bash(npm ci),Bash(node \"my check.mjs\")`],
      ["npm ci && cd server && uv run pytest && cd .. && npm test", "Bash(npm ci)"],
    ])("allows Claude exactly the parts of %j", (check, rules) => {
      expect(defaultCommand({ ...claude, check }, "b.md")).toBe(`${edit} --allowedTools "${rules}" --max-turns 200`);
    });

    it("adds no rules when nothing of the check can run alone", () => {
      const check = "cd server && uv run pytest";
      expect(defaultCommand({ ...claude, check }, "b.md")).toBe(`${edit} --max-turns 200`);
      expect(defaultCommand({ ...claude, check, token: "t" }, "b.md")).toContain(`${edit} --allowedTools mcp__whipster__list_agents,`);
      expect(defaultCommand({ ...job, client: "grok", check }, "b.md")).not.toContain("--allow ");
    });

    it.each([
      ['npm ci && node "a && b.mjs" && npm test', ["npm ci", "npm test"]],
      ["npm ci && sh -c 'a && npm run b && c' && npm test", ["npm ci", "npm test"]],
      ['npm ci && node -e "process.exit(0)"', ["npm ci"]],
      ["pytest -k a,b && npm test", ["npm test"]],
      ["npm run a\nnpm run b && npm test", ["npm test"]],
      ["npx prettier src/* && npm test", ["npm test"]],
      ["echo %PATH% && echo $HOME && echo `id` && npm test | tee log && npm ci", ["npm ci"]],
      ["(cd server && npm ci && npm test)", []],
      ['npm ci && node "open && npm test', []],
      [String.raw`node "a \" && npm run b && \" c"`, []],
      ["npm run cd-check && npm test", ["npm run cd-check", "npm test"]],
    ])("finds the commands that can run alone in %j", (check, commands) => {
      expect(commandsIn(check)).toEqual(commands);
    });

    it("keeps the rules next to the bridge tools and in a resumed run", () => {
      const rules = '"Bash(npm test)"';
      const tools = "mcp__whipster__list_agents,mcp__whipster__send_task,mcp__whipster__wait_for_result,mcp__whipster__read_change,mcp__whipster__decide_change";
      expect(defaultCommand({ ...claude, token: "t" }, "b.md")).toBe(`${edit} --allowedTools ${rules},${tools} --max-turns 200`);
      expect(defaultCommand(claude, "b.md", "cart-1")).toBe(`${edit} --allowedTools ${rules} --max-turns 40 --resume cart-1`);
    });

    it("gives Grok one rule per flag", () => {
      expect(defaultCommand({ ...job, client: "grok", check: 'npm ci && node "my check.mjs"' }, "b.md")).toBe(
        String.raw`grok --sandbox workspace --permission-mode acceptEdits --output-format streaming-json --allow "Bash(npm ci)" --allow "Bash(node \"my check.mjs\")" --max-turns 200 --prompt-file "b.md"`,
      );
    });

    it("leaves read mode, run mode and the other agents as they were", () => {
      const read = { ...claude, check: "" };
      const run = { ...read, output: "var/out" };
      expect(defaultCommand(read, "b.md")).toBe("claude -p --output-format json --tools Read,Glob,Grep --max-turns 80");
      expect(defaultCommand(run, "b.md")).toBe(
        "claude -p --output-format json --tools Bash,Read,Glob,Grep,Write,Edit,WebFetch,WebSearch --allowedTools Bash,Write,Edit,WebFetch,WebSearch --max-turns 80",
      );
      expect(defaultCommand({ ...read, client: "grok" }, "b.md")).toBe(
        'grok --sandbox read-only --permission-mode dontAsk --allow Read --allow Grep --deny Edit --deny Write --deny "mcp__*" --output-format streaming-json --max-turns 80 --prompt-file "b.md"',
      );
      expect(defaultCommand({ ...run, client: "grok" }, "b.md")).toBe(
        'grok --sandbox workspace --permission-mode dontAsk --allow Read --allow Grep --allow Bash --allow Write --allow Edit --allow WebFetch --output-format streaming-json --max-turns 80 --prompt-file "b.md"',
      );
      expect(defaultCommand(job, "b.md")).toBe("codex exec --skip-git-repo-check -c approval_policy=never --sandbox workspace-write -");
      expect(defaultCommand({ ...job, client: "opencode" }, "b.md")).toBe("opencode run --agent build");
    });

    it("asks in the brief to run only the commands that were allowed", () => {
      const check = "npm ci && npm test && cd server && uv run pytest";
      for (const client of ["claude", "grok"] as const) {
        const text = briefOf({ ...job, client, check });
        expect(text).toContain(`checked with: ${check}\nYou may run these commands`);
        expect(text).toContain("fix what fails:\n- npm ci\n- npm test\nRun each shell command alone.");
        expect(text).not.toContain("git status");
        expect(retryOf({ ...job, client, check }, "failed")).toContain("- npm ci\n- npm test\n");
      }
      for (const text of [
        briefOf({ ...claude, check: "cd server && uv run pytest" }),
        briefOf({ ...job, check }),
        briefOf({ ...claude, check }, false, true),
      ]) {
        expect(text).toContain("Your work is then checked with: ");
        expect(text).not.toContain("You may run these commands");
      }
    });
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

  it("tells the agent that the environment is ready and which command did it, also in the second try", () => {
    const prepared = { ...job, prepare: "npm ci" };
    const ready = "The environment in this folder is ready. Whipster prepared it with: npm ci\nYour work is then checked with: npm test";
    expect(briefOf(prepared)).toContain(ready);
    expect(retryOf(prepared, "1 failed")).toContain(ready);
    expect(briefOf(job)).not.toContain("environment");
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

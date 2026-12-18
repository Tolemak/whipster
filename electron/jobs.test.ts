import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, JobResult, Runners } from "../src/core/runners.ts";
import { settleChange, startJob } from "./jobs.ts";
import { makeHome, removeHome } from "./test-home.ts";

let home: string;
let shop: string;
const SLOW_MS = 120_000;
let template: string;
const JOB: Job = { id: "1", client: "codex", cwd: "", text: "Fix the cart", check: "", place: "", notes: "", judges: false };
const git = (...args: string[]) => execFileSync("git", ["-C", shop, ...args], { encoding: "utf8" });

function fakeCodex(code: string): void {
  fakeAgent("codex", code);
}

function fakeAgent(client: Job["client"], code: string): void {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, `${client}.mjs`), code);
  writeFileSync(join(bin, `${client}.cmd`), `@node "%~dp0${client}.mjs" %*\r\n`);
  writeFileSync(join(bin, client), `#!/bin/sh\nexec node "$(dirname "$0")/${client}.mjs" "$@"\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
}

function perform(job: Partial<Job>, runners: Runners = {}, timeoutMs = 50_000): Promise<JobResult> {
  return new Promise((resolve) => {
    startJob({ ...JOB, cwd: shop, ...job }, { folder: join(home, "runs"), runners, timeoutMs }, resolve);
  });
}

beforeAll(() => {
  template = makeHome("template");
  shop = template;
  git("init", "-q");
  writeFileSync(join(shop, "cart.txt"), "old");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "start");
}, SLOW_MS);

afterAll(() => removeHome(template), SLOW_MS);

beforeEach(() => {
  home = makeHome("jobs");
  shop = join(home, "shop");
  cpSync(template, shop, { recursive: true });
}, SLOW_MS);

afterEach(async () => {
  vi.unstubAllEnvs();
  await removeHome(home);
}, SLOW_MS);

describe("background jobs", { timeout: SLOW_MS }, () => {
  it("reads without a check and cleans up its notes", async () => {
    fakeCodex('process.stdin.on("data", (d) => console.log("asked:", String(d).split("\\n")[0], process.env.WHIPSTER_RUN));');
    expect(await perform({})).toEqual({ failure: null, stopReason: null, report: "asked: Fix the cart 1", tokens: null, place: "" });
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  it.each(["codex", "opencode"] as const)("finishes a %s review and edit without turn or resume flags", async (client) => {
    fakeAgent(client, `
      if (process.argv.some(arg => ["--max-turns", "--resume", "-r"].includes(arg))) process.exit(1);
      console.log("Cart reviewed");
    `);
    expect(await perform({ client })).toMatchObject({ failure: null, report: "Cart reviewed" });
    const check = 'node -e "process.exit(0)"';
    expect(await perform({ client, check })).toMatchObject({
      failure: null, report: `Cart reviewed\n\nCheck "${check}", attempt 1: passed\n\nNo files were changed.`,
    });
  });

  it("checks the finished Claude edit after resuming and charges both turns without cache reads", async () => {
    fakeAgent("claude", `
      import { readFileSync, writeFileSync } from "node:fs";
      const args = process.argv.join(" ");
      const prompt = readFileSync(0, "utf8");
      if (!args.includes("-p --output-format json")) process.exit(1);
      console.log("Starting Claude");
      const metadata = "x".repeat(210000);
      if (args.includes("--max-turns 200")) {
        writeFileSync("cart.txt", "started");
        console.log(JSON.stringify({ subtype: "error_max_turns", is_error: true, session_id: "cart-1", metadata,
          usage: { input_tokens: 9, output_tokens: 3, cache_creation_input_tokens: 4, cache_read_input_tokens: 200 } }));
        process.exitCode = 1;
      } else if (args.includes("--max-turns 40 --resume cart-1") && prompt.includes("Finish only what is needed")
        && readFileSync("cart.txt", "utf8") === "started") {
        writeFileSync("cart.txt", "ready");
        console.log(JSON.stringify({ result: "Fixed the cart", metadata, usage: { input_tokens: 5, output_tokens: 2 } }));
      } else process.exit(1);
    `);
    const check = "node -e \"process.exit(require('fs').readFileSync('cart.txt','utf8')==='ready'?0:1)\"";
    const result = await perform({ client: "claude", check });
    expect(result).toMatchObject({ failure: null, stopReason: null, tokens: 23 });
    expect(result.report).toBe(`Fixed the cart\n\nCheck "${check}", attempt 1: passed\n\nChanged files:\nM\tcart.txt`);
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
  });

  it("keeps a finished Claude review successful when one command was denied on the way", async () => {
    fakeAgent("claude", `
      console.log(JSON.stringify({ result: "Read the cart; could not run the tests", permission_denials: [{ tool_name: "Bash" }] }));
    `);
    expect(await perform({ client: "claude" })).toMatchObject({
      failure: null, stopReason: null, report: "Read the cart; could not run the tests",
    });
  });

  it("stops a failed Claude review on denied access", async () => {
    fakeAgent("claude", `
      console.log(JSON.stringify({ is_error: true, result: "Could not read the cart", permission_denials: [{ tool_name: "Read" }] }));
    `);
    expect(await perform({ client: "claude" })).toMatchObject({
      failure: "agent", stopReason: "permission", report: "Could not read the cart",
    });
  });

  it.each([
    { result: "Usage limit reached" },
    { result: "Rate limit exceeded" },
    { result: "Review interrupted", message: "Too many requests" },
  ])("stops the review for a limit when Claude reports the error in %j", async (fields) => {
    fakeAgent("claude", `console.log(JSON.stringify({ is_error: true, ...${JSON.stringify(fields)} }));`);
    expect(await perform({ client: "claude" })).toMatchObject({
      failure: "limit", stopReason: "limit", report: fields.result,
    });
  });

  it.each(["claude", "grok", "codex"] as const)("treats a failed %s review about quotas as an agent error", async (client) => {
    const answer = "Review the rate limit and permission required for checkout";
    const output = { claude: JSON.stringify({ result: answer }), grok: JSON.stringify({ type: "text", data: answer }), codex: answer };
    fakeAgent(client, `console.log(${JSON.stringify(output[client])}); process.exitCode = 1;`);
    expect(await perform({ client })).toMatchObject({ failure: "agent", stopReason: null, report: answer });
  });

  it.each([{}, { usage: { input_tokens: 10, output_tokens: 5 } }])("returns Grok's answer and total after large tool output with end fields %j", async (fields) => {
    fakeAgent("grok", `
      const args = process.argv.join(" ");
      if (!args.includes("--permission-mode dontAsk --allow Read --allow Grep --deny Edit --deny Write --deny mcp__*")
        || !args.includes("--output-format streaming-json --max-turns 80")) process.exit(1);
      const send = event => console.log(JSON.stringify(event));
      send({ type: "usage", usage: { input_tokens: 7, output_tokens: 4, cache_read_input_tokens: 100 } });
      send({ type: "tool_call_update", rawOutput: "x".repeat(210000) });
      send({ type: "thought", data: "private" });
      send({ type: "text", data: "No " });
      send({ type: "text", data: "issues" });
      send({ type: "usage", usage: { input_tokens: 3, output_tokens: 1 } });
      send({ type: "end", stopReason: "end_turn", ...${JSON.stringify(fields)} });
    `);
    expect(await perform({ client: "grok" })).toEqual({ failure: null, stopReason: null, report: "No issues", tokens: 15, place: "" });
  });

  it("accepts Grok's completed review after a rate limit warning on stderr", async () => {
    fakeAgent("grok", `
      console.error("Rate limit exceeded, retrying");
      console.log(JSON.stringify({ type: "text", data: "Cart reviewed" }));
      console.log(JSON.stringify({ type: "end", stopReason: "end_turn" }));
    `);
    expect(await perform({ client: "grok" })).toMatchObject({
      failure: null, stopReason: null, report: "Cart reviewed",
    });
  });

  it.each([false, true])("charges Grok's final CRLF usage once when earlier usage was reported: %s", async (earlier) => {
    fakeAgent("grok", `
      const send = event => process.stdout.write(JSON.stringify(event) + "\\r\\n");
      if (${earlier}) send({ type: "usage", usage: { input_tokens: 2 } });
      send({ type: "text", data: "No issues" });
      send({ type: "end", usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 3, cache_read_input_tokens: 100 } });
    `);
    expect(await perform({ client: "grok" })).toMatchObject({ failure: null, report: "No issues", tokens: 18 });
  });

  it("shows Grok's plain stdout error when the stream ends without an answer", async () => {
    fakeAgent("grok", `
      console.log(JSON.stringify({ type: "usage", usage: { output_tokens: 2 } }));
      process.stdout.write("Worker failed\\r\\nConnection closed");
      process.exitCode = 1;
    `);
    expect(await perform({ client: "grok" })).toMatchObject({
      failure: "agent", stopReason: null, report: "Worker failed\nConnection closed", tokens: 2,
    });
  });

  it("keeps the unfinished Grok edit without running its check when the extra turns run out", async () => {
    fakeAgent("grok", `
      import { readFileSync, writeFileSync } from "node:fs";
      const args = process.argv.join(" ");
      const send = event => console.log(JSON.stringify(event));
      send({ type: "usage", usage: { input_tokens: 6, output_tokens: 2 } });
      if (args.includes("--max-turns 200")) {
        writeFileSync("cart.txt", "partial");
        send({ type: "end", stopReason: "max_turn_requests", sessionId: "cart-2" });
      } else if (args.includes("--max-turns 40 -r cart-2") && readFileSync(process.argv.at(-1), "utf8").includes("final report")) {
        writeFileSync("resumed", "", { flag: "wx" });
        send({ type: "text", data: "Still unfinished" });
        send({ type: "max_turns_reached", sessionId: "cart-2" });
      } else process.exit(1);
    `);
    const result = await perform({ client: "grok", check: "node -e \"require('fs').writeFileSync('checked','')\"" });
    expect(result).toMatchObject({ failure: "agent", stopReason: "max-turns", tokens: 16 });
    expect(result.report).toContain("Still unfinished");
    expect(readFileSync(join(result.place, "cart.txt"), "utf8")).toBe("partial");
    expect(existsSync(join(result.place, "checked"))).toBe(false);
  });

  it("stops a Claude review without resuming when the turn limit has no session ID", async () => {
    fakeAgent("claude", `
      if (!process.argv.join(" ").includes("--max-turns 80")) process.exit(1);
      console.log(JSON.stringify({ subtype: "error_max_turns", result: "Only reviewed the cart", usage: { output_tokens: 9 } }));
    `);
    expect(await perform({ client: "claude" })).toEqual({
      failure: "agent", stopReason: "max-turns", tokens: 9, report: "Only reviewed the cart", place: "",
    });
  });

  it.each(["error", "diagnostic"])("reports a permission stop when Grok cannot ask for access and sends an %s event", async (type) => {
    fakeAgent("grok", `console.log(JSON.stringify({ type: "${type}", message: "Permission required for Read" }));process.exitCode = 1;`);
    expect(await perform({ client: "grok" })).toMatchObject({
      failure: "agent", stopReason: "permission", report: "Permission required for Read",
    });
  });

  it("changes files in a separate worktree and tries again when the check fails", async () => {
    fakeCodex(`
      import { existsSync, writeFileSync } from "node:fs";
      writeFileSync("cart.txt", existsSync("tried") ? "good" : "bad");
      writeFileSync("tried", "");
      console.log("done");
    `);
    const check = "node -e \"process.exit(require('fs').readFileSync('cart.txt','utf8')==='good'?0:1)\"";
    const { failure, report, place } = await perform({ check });
    expect(failure).toBeNull();
    expect(report).toContain("attempt 2: passed");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
    expect(readdirSync(join(home, "runs"))).toHaveLength(1);
    expect(report).toContain("M\tcart.txt\nA\ttried");
    expect(readFileSync(join(place, "cart.txt"), "utf8")).toBe("good");
  });

  it("reports a failed check and removes an unchanged worktree", async () => {
    fakeCodex('console.log("nothing to do");');
    const { failure, report } = await perform({ check: "node -e \"console.log('1 failed');process.exit(1)\"" });
    expect(failure).toBe("check");
    expect(report).toContain("1 failed");
    expect(report).toContain("No files were changed");
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  it("fails clearly when the agent fails or the folder is not a repository", async () => {
    fakeCodex('console.error("You hit your limit\\ntokens used\\n26 386");process.exit(3);');
    expect(await perform({})).toMatchObject({ failure: "limit", stopReason: "limit", tokens: 26_386 });
    expect((await perform({ check: "npm test" })).report).toContain("hit your limit");
    expect(await perform({ check: "npm test", cwd: home })).toMatchObject({ failure: "setup", report: expect.stringContaining("not a git repository") });
  });

  it("uses the user's own command and reads the report it names", async () => {
    const tool = join(home, "own.mjs");
    const file = join(home, "report.md");
    writeFileSync(file, "From a file");
    writeFileSync(tool, 'console.log(JSON.stringify({ file: process.argv[2] }));');
    const command = [process.execPath, tool, file];
    expect((await perform({}, { codex: { read: command, edit: command, report: ["nope", "file"] } })).report).toBe("From a file");
    expect((await perform({}, { codex: { read: command, edit: command, report: ["nope"] } })).report).toContain("report.md");
    const missing = ["whipster-no-such-tool"];
    expect((await perform({}, { codex: { read: missing, edit: missing, report: [] } })).failure).toBe("agent");
    const summary = (value: object, code = 0) => {
      writeFileSync(tool, `console.log(${JSON.stringify(JSON.stringify(value))});process.exit(${code});`);
      return perform({}, { codex: { read: command, edit: command, report: [] } });
    };
    expect(await summary({ tokens: 12, worktree: "C:/copy" })).toMatchObject({ failure: null, tokens: 12, place: "C:/copy" });
    expect(await summary({ worktree: "C:/copy", removed: true })).toMatchObject({ place: "" });
    expect(await summary({ limit: "until 5pm", tests: "fail" }, 3)).toMatchObject({ failure: "limit" });
    expect(await summary({ tests: "fail" }, 2)).toMatchObject({ failure: "check", stopReason: null });
    expect(await summary({ report: "Review rate limit handling" }, 2)).toMatchObject({ failure: "agent", stopReason: null });
    expect(await summary({ tests: "fail", stopReason: "permission", tokens: 8 }, 2)).toMatchObject({
      failure: "agent", stopReason: "permission", tokens: 8,
    });
    expect(await summary({ stopReason: "timeout" }, 2)).toMatchObject({ failure: "timeout", stopReason: "timeout" });
  });

  it("stops the agent on request and after the time limit", async () => {
    const mark = join(home, "survived");
    fakeCodex(`setTimeout(() => (await import("node:fs")).writeFileSync(${JSON.stringify(mark)}, ""), 2500);`.replace("() =>", "async () =>"));
    const late = await perform({}, {}, 600);
    expect(late.report).toContain("ran out of time");
    expect(late).toMatchObject({ failure: "timeout", stopReason: "timeout" });
    const finish = vi.fn<(result: JobResult) => void>();
    const stop = startJob(
      { ...JOB, cwd: shop },
      { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 },
      finish,
    );
    setTimeout(stop, 500);
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1), 30_000);
    expect(finish.mock.calls[0]?.[0].failure).toBe("agent");
    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect(existsSync(mark)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("kills a group that ignores termination before it can finish its work", async () => {
    fakeCodex(`
      import { writeFileSync } from "node:fs";
      process.on("SIGTERM", () => {});
      writeFileSync("ready", "waiting");
      setTimeout(() => writeFileSync("cart.txt", "survived"), 4000);
    `);
    const finished = Promise.withResolvers<JobResult>();
    const stop = startJob({ ...JOB, cwd: shop }, { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 }, finished.resolve);
    await vi.waitFor(() => expect(readFileSync(join(shop, "ready"), "utf8")).toBe("waiting"), 5000);
    stop();
    expect((await finished.promise).failure).toBe("agent");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
  });

  it("does not start the agent when it is stopped while the worktree is made", async () => {
    const mark = join(home, "started");
    fakeCodex(`import { writeFileSync } from "node:fs";writeFileSync(${JSON.stringify(mark)}, "");`);
    await new Promise<JobResult>((resolve) => {
      const stop = startJob({ ...JOB, cwd: shop, check: "npm test" }, { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 }, resolve);
      setTimeout(stop, 5);
    });
    expect(existsSync(mark)).toBe(false);
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  describe("a worktree after an error", () => {
    const worktrees = () => git("worktree", "list", "--porcelain").match(/^worktree /gmu)?.length;

    it("is removed when Git could not finish making it", async () => {
      const hook = join(shop, ".git", "hooks", "post-checkout");
      mkdirSync(join(shop, ".git", "hooks"), { recursive: true });
      writeFileSync(hook, "#!/bin/sh\necho broken hook >&2\nexit 1\n", { mode: 0o755 });
      expect(await perform({ check: "npm test" })).toMatchObject({ failure: "setup", place: "" });
      expect(readdirSync(join(home, "runs"))).toEqual([]);
      expect(worktrees()).toBe(1);
    });

    it("is removed when the agent could not be started in it", async () => {
      const places: string[] = [];
      const { failure, place } = await new Promise<JobResult>((resolve) => {
        startJob({ ...JOB, cwd: shop, check: "npm test" }, { folder: join(home, "runs"), runners: {}, timeoutMs: 50_000 }, resolve, (next) => {
          places.push(next);
          if (next !== "") {
            mkdirSync(`${next}.md`);
          }
        });
      });
      expect({ failure, place }).toEqual({ failure: "setup", place: "" });
      expect(places).toEqual([expect.stringContaining("whipster-"), ""]);
      expect(existsSync(places[0] ?? "")).toBe(false);
      expect(worktrees()).toBe(1);
    });

    it("stays and is named when it may hold work", async () => {
      fakeCodex('import { renameSync, writeFileSync } from "node:fs";writeFileSync("menu.txt", "menu");renameSync(".git", "moved");');
      const { failure, place } = await perform({ check: "node --version" });
      expect(failure).toBe("setup");
      expect(readFileSync(join(place, "menu.txt"), "utf8")).toBe("menu");
    });

    it("is removed when a program still holds its folder for a moment", async () => {
      fakeCodex(`
        import { spawn } from "node:child_process";
        spawn(process.execPath, ["-e", "setTimeout(() => {}, 2500)"], { detached: true, stdio: "ignore" }).unref();
      `);
      expect(await perform({ check: "node --version" })).toMatchObject({ failure: null, place: "" });
      expect(readdirSync(join(home, "runs"))).toEqual([]);
      expect(worktrees()).toBe(1);
    });
  });

  describe("a finished change", () => {
    const check = "node --version";
    const work = `
      import { appendFileSync, writeFileSync } from "node:fs";
      import { execFileSync } from "node:child_process";
      appendFileSync("cart.txt", " and new");
      writeFileSync("menu.txt", "menu");
      execFileSync("git", ["add", "cart.txt"]);
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "work"]);
      console.log("done");
    `;
    const settle = (place: string, verdict: "accept" | "reject") => settleChange(join(home, "runs"), shop, place, verdict);

    function filter(direction: "clean" | "smudge", code: string): void {
      const script = join(home, "filter.mjs");
      writeFileSync(script, `
        import { readFileSync, writeFileSync } from "node:fs";
        const content = readFileSync(0);
        ${code}
        process.stdout.write(content);
      `);
      writeFileSync(join(shop, ".git", "info", "attributes"), "cart.txt filter=cart\n");
      git("config", `filter.cart.${direction === "clean" ? "smudge" : "clean"}`, "cat");
      git("config", `filter.cart.${direction}`, `node "${script.replaceAll("\\", "/")}"`);
      git("config", "filter.cart.required", "true");
    }

    it("judges and accepts only changes under the requested subfolder even when the agent commits outside it", async () => {
      const cwd = join(shop, "app[1]");
      mkdirSync(cwd);
      writeFileSync(join(cwd, "cart.txt"), "inside");
      git("add", "-A");
      git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "app");
      fakeCodex(`
        import { writeFileSync } from "node:fs";
        import { execFileSync } from "node:child_process";
        writeFileSync("../cart.txt", "outside");
        writeFileSync("cart.txt", "inside and new");
        execFileSync("git", ["add", "-A", ".."]);
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "work"]);
        writeFileSync("../extra.txt", "outside");
        writeFileSync("menu.txt", "menu");
      `);
      const { place } = await perform({ check, cwd });
      fakeCodex('process.stdin.pipe(process.stdout);');
      const { report, seal } = await perform({ cwd, place, judges: true });
      expect(report).toContain("+inside and new");
      expect(report).not.toContain("+outside");
      await settleChange(join(home, "runs"), cwd, place, "accept", seal);
      expect(readFileSync(join(cwd, "menu.txt"), "utf8")).toBe("menu");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
      expect(existsSync(join(shop, "extra.txt"))).toBe(false);
    });

    it("keeps and reports a late write in the worktree while the accepted patch is applied", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      const late = join(place, "late.txt");
      filter("smudge", `writeFileSync(${JSON.stringify(late)}, "late work");`);
      const message = await settle(place, "accept");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old and new");
      expect(message).toContain(place);
      expect(message).toContain("changed");
      expect(readFileSync(late, "utf8")).toBe("late work");
    });

    it("accepts one of two competing cart edits and leaves the conflicting patch entirely unapplied", async () => {
      const runs = join(home, "runs");
      const copies = ["first", "second"].map((name) => {
        const place = join(runs, name);
        git("worktree", "add", "-q", "--detach", place, "HEAD");
        writeFileSync(join(place, "cart.txt"), name);
        writeFileSync(join(place, name), name);
        return place;
      });
      filter("clean", 'if (String(content) === "old") await new Promise((resolve) => setTimeout(resolve, 2000));');
      const results = await Promise.allSettled(copies.map((place) => settle(place, "accept")));
      const winner = readFileSync(join(shop, "cart.txt"), "utf8");
      const loser = winner === "first" ? "second" : "first";
      expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(String(results.find((result) => result.status === "rejected")?.reason)).toContain("cart.txt");
      expect(readFileSync(join(shop, winner), "utf8")).toBe(winner);
      expect(existsSync(join(shop, loser))).toBe(false);
      expect(readFileSync(join(runs, loser, "cart.txt"), "utf8")).toBe(loser);
    });

    it("keeps work that the agent committed and brings it in without a commit", async () => {
      fakeCodex(work);
      const { failure, report, place } = await perform({ check });
      expect(failure).toBeNull();
      expect(report).toContain("The agent committed its work");
      expect(report).toContain("M\tcart.txt\nA\tmenu.txt");
      expect(await settle(place, "accept")).toContain("not committed");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old and new");
      expect(readFileSync(join(shop, "menu.txt"), "utf8")).toBe("menu");
      expect(git("rev-list", "--count", "HEAD").trim()).toBe("1");
      expect(readdirSync(join(home, "runs"))).toEqual([]);
    });

    it("touches nothing when the change does not fit any more", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      writeFileSync(join(shop, "cart.txt"), "something else");
      await expect(settle(place, "accept")).rejects.toThrow("cart.txt");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("something else");
      expect(existsSync(join(shop, "menu.txt"))).toBe(false);
      expect(existsSync(join(place, "menu.txt"))).toBe(true);
    });

    it("is refused when it changed after it was judged or is not a worktree of the project", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      fakeCodex('console.log("VERDICT: accept");');
      const status = () => execFileSync("git", ["-C", place, "status", "--porcelain"], { encoding: "utf8" });
      const before = status();
      const { seal } = await perform({ place, judges: true });
      expect(status()).toBe(before);
      writeFileSync(join(place, "late.txt"), "late");
      await expect(settleChange(join(home, "runs"), shop, place, "accept", seal)).rejects.toThrow("after they were judged");
      expect(existsSync(join(shop, "menu.txt"))).toBe(false);
      rmSync(join(place, "late.txt"));
      writeFileSync(join(shop, "mine.txt"), "mine");
      await expect(settle(shop, "reject")).rejects.toThrow("not a separate worktree");
      expect(git("diff", "--cached", "--name-only")).toBe("");
      expect(await settleChange(join(home, "runs"), shop, place, "accept", seal)).toContain("not committed");
    });

    it("brings in only the task's change after the project moves to an older branch", async () => {
      git("branch", "older");
      writeFileSync(join(shop, "unrelated.txt"), "other work");
      git("add", "-A");
      git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "unrelated");
      fakeCodex(work);
      const { place } = await perform({ check });
      git("checkout", "-q", "older");
      await settle(place, "accept");
      expect(readFileSync(join(shop, "menu.txt"), "utf8")).toBe("menu");
      expect(existsSync(join(shop, "unrelated.txt"))).toBe(false);
    });

    it("leaves a patch behind when it is rejected", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      const [, file = ""] = /git apply "(.+)"/u.exec(await settle(place, "reject")) ?? [];
      expect(existsSync(place)).toBe(false);
      git("apply", file);
      expect(readFileSync(join(shop, "menu.txt"), "utf8")).toBe("menu");
    });

    it("goes back to the same worktree with notes", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      fakeCodex('process.stdin.on("data", (d) => console.log(String(d)));');
      const again = await perform({ check, place, notes: "Add prices" });
      expect(again.place).toBe(place);
      expect(again.report).toContain("is already in this folder. It was sent back with these notes:\nAdd prices");
      expect(again.report).toContain("menu.txt");
    });

    it("can be shown to another agent, unless it is too long", async () => {
      fakeCodex(work);
      const { place } = await perform({ check });
      fakeCodex('process.stdin.on("data", (d) => console.log(String(d)));');
      const judged = await perform({ place, judges: true });
      expect(judged.report).toContain("+old and new");
      writeFileSync(join(place, "long.txt"), "x\n".repeat(40_000));
      expect(await perform({ place, judges: true })).toMatchObject({ failure: "setup", place });
      expect(readdirSync(join(home, "runs"))).toHaveLength(1);
    });
  });
});

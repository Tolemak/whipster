import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { opendir, readlink, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shorten } from "../src/core/ledger.ts";
import { verdictIn, type Job, type JobResult } from "../src/core/runners.ts";
import { missingBash } from "./check.ts";
import { clearCommitCopies, settleChange } from "./jobs.ts";
import { programOf, shellOf, systemProgram } from "./lookup.ts";
import { PRIVATE_MODE, removeHome, removeNow } from "./test-home.ts";
import {
  commit, fakeAgent, fakeCodex, git, GIT_TIMEOUT, home, JOB, LINK_TYPE, onGitCall, perform, performOnWindows, setUpJobs, setUpLinks, shop, start,
} from "./test-jobs.ts";

vi.mock("node:child_process", async (importOriginal) => {
  const processes = await importOriginal<typeof import("node:child_process")>();
  return { ...processes, spawn: vi.fn<typeof processes.spawn>(processes.spawn) };
});

vi.mock("./check.ts", async (importOriginal) => {
  const check = await importOriginal<typeof import("./check.ts")>();
  return { ...check, missingBash: vi.fn<typeof check.missingBash>(check.missingBash) };
});

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    chmodSync: vi.fn<typeof fs.chmodSync>(fs.chmodSync),
    existsSync: vi.fn<typeof fs.existsSync>(fs.existsSync),
    readdirSync: vi.fn<typeof fs.readdirSync>(fs.readdirSync),
  };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    opendir: vi.fn<typeof fs.opendir>(fs.opendir),
    readlink: vi.fn<typeof fs.readlink>(fs.readlink),
    symlink: vi.fn<typeof fs.symlink>(fs.symlink),
    unlink: vi.fn<typeof fs.unlink>(fs.unlink),
  };
});

async function breakCheckout(code: string): Promise<void> {
  const script = join(home, "checkout.mjs");
  writeFileSync(script, `
    import { execFileSync } from "node:child_process";
    import { renameSync } from "node:fs";
    const [program, ...args] = process.argv.slice(2);
    execFileSync(program, args, { stdio: "ignore" });
    process.chdir(args.at(-2));
    ${code}
    process.exitCode = 1;
  `);
  await onGitCall("add", (program, args) => [process.execPath, [script, program, ...args]]);
}

function mostAtOnce<Args extends readonly unknown[], Result>(work: (...args: Args) => Promise<Result>) {
  const seen = { now: 0, most: 0 };
  const watched = async (...args: Args): Promise<Result> => {
    seen.now += 1;
    seen.most = Math.max(seen.most, seen.now);
    await new Promise((resolve) => setTimeout(resolve, 5));
    try {
      return await work(...args);
    } finally {
      seen.now -= 1;
    }
  };
  return { seen, watched };
}

setUpJobs();

describe("background jobs", () => {
  it("reads without a check and cleans up its notes", async () => {
    fakeCodex('process.stdin.on("data", (d) => console.log("asked:", String(d).split("\\n")[0], process.env.WHIPSTER_RUN));');
    expect(await perform({})).toEqual({ failure: null, stopReason: null, report: "asked: Fix the cart 1", tokens: null, place: "" });
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  it.each(["codex", "opencode"] as const)("finishes a %s review and edit without turn or resume flags", GIT_TIMEOUT, async (client) => {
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

  it("checks the finished Claude edit after resuming and charges both turns without cache reads", GIT_TIMEOUT, async () => {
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

  it.each(["claude", "grok"] as const)("hands %s the rules for the check whole, quotes included", GIT_TIMEOUT, async (client) => {
    writeFileSync(join(shop, "my check.cjs"), "");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "check");
    fakeAgent(client, `
      const args = process.argv.slice(2).filter((arg) => arg.startsWith("Bash(")).join(",");
      console.log(JSON.stringify(${client === "claude" ? "{ result: args }" : '{ type: "text", data: args }'}));
    `);
    const { failure, report } = await perform({ client, check: 'node --version && node "my check.cjs"' });
    expect(failure).toBeNull();
    expect(report.split("\n")[0]).toBe('Bash(node --version),Bash(node "my check.cjs")');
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

  it("keeps the unfinished Grok edit without running its check when the extra turns run out", GIT_TIMEOUT, async () => {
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

  it("changes files in a separate worktree and tries again when the check fails", GIT_TIMEOUT, async () => {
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

  it("runs at most two checks at once and lets a stopped job leave the line", GIT_TIMEOUT, async () => {
    const agents = join(home, "agents.log");
    const gate = join(home, "gate");
    const log = join(home, "checks.log");
    fakeCodex(`import { appendFileSync } from "node:fs";appendFileSync(${JSON.stringify(agents)}, "a");console.log("ready");`);
    writeFileSync(join(home, "check.cjs"), `
      const fs = require("fs");
      fs.appendFileSync(${JSON.stringify(log)}, "+");
      const wait = setInterval(() => {
        if (!fs.existsSync(${JSON.stringify(gate)})) return;
        clearInterval(wait);
        setTimeout(() => fs.appendFileSync(${JSON.stringify(log)}, "-"), 300);
      }, 50);
    `);
    const check = `node "${join(home, "check.cjs")}"`;
    const all = [1, 2, 3, 4].map(() => perform({ check }));
    await vi.waitFor(() => expect(readFileSync(log, "utf8")).toContain("++"), { timeout: 60_000 });
    await vi.waitFor(() => expect(readFileSync(agents, "utf8")).toBe("aaaa"), { timeout: 60_000 });
    const left = Promise.withResolvers<JobResult>();
    const stop = start({ ...JOB, cwd: shop, check }, { folder: join(home, "runs"), runners: {}, timeoutMs: 50_000 }, left.resolve);
    await vi.waitFor(() => expect(readFileSync(agents, "utf8")).toBe("aaaaa"), { timeout: 60_000 });
    stop();
    expect((await left.promise).failure).not.toBeNull();
    writeFileSync(gate, "");
    expect((await Promise.all(all)).map(({ failure }) => failure)).toEqual([null, null, null, null]);
    let running = 0;
    const most = Array.from(readFileSync(log, "utf8")).map((mark) => (running += mark === "+" ? 1 : -1));
    expect(Math.max(...most)).toBe(2);
  });

  it("reports a failed check and removes an unchanged worktree", GIT_TIMEOUT, async () => {
    fakeCodex('console.log("nothing to do");');
    const { failure, report } = await perform({ check: "node -e \"console.log('1 failed');process.exit(1)\"" });
    expect(failure).toBe("check");
    expect(report).toContain("attempt 2: failed.");
    expect(report).toContain("No files were changed");
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  describe("a check that does not pass", GIT_TIMEOUT, () => {
    const runs = () => readFileSync(join(home, "agent.log"), "utf8");
    const work = (file: string, answer = "done") => `
      import { appendFileSync, writeFileSync } from "node:fs";
      appendFileSync(${JSON.stringify(join(home, "agent.log"))}, "+");
      writeFileSync(${JSON.stringify(file)}, "new");
      process.stdout.write(${JSON.stringify(answer)});
    `;
    const never = 'node -e "process.exit(1)"';

    it("is told apart when its command does not exist, without asking the agent again", async () => {
      fakeCodex(work("cart.txt"));
      const result = await perform({ check: "whipster-no-such-tool --run" });
      expect(result).toMatchObject({ failure: "check-not-run", stopReason: null, report: expect.stringMatching(/attempt 1: could not run\. A command was not found/u), checkFailure: { code: process.platform === "win32" ? 1 : 127, output: expect.stringContaining("whipster-no-such-tool") } });
      expect(result.report).not.toContain("failed:");
      expect(readFileSync(join(result.place, "cart.txt"), "utf8")).toBe("new");
      expect(runs()).toBe("+");
    });

    it.each([
      { file: "cart.txt", failure: "check-not-run", tries: "+" },
      { file: "pyproject.toml", failure: "check", tries: "++" },
    ])("gives $failure when a setup step fails after a change of $file", async ({ file, failure, tries }) => {
      fakeCodex(work(file));
      fakeAgent("uv", 'console.error("no network");process.exit(1);');
      const result = await perform({ check: `uv sync && ${never}` });
      expect(result.failure).toBe(failure);
      expect(result.checkFailure).toMatchObject({ step: "uv sync", code: 1, signal: null, timedOut: false, output: "no network" });
      expect(result.report.includes('The setup step "uv sync" failed')).toBe(failure === "check-not-run");
      expect(runs()).toBe(tries);
    });

    it("stays failed after a finished setup, with the last output and without the marks of its steps", async () => {
      fakeCodex(work("cart.txt"));
      fakeAgent("uv", 'console.log("synced");');
      const { failure, report, checkFailure } = await perform({ check: `uv sync && node -e "console.log('127 failing');process.exit(127)"` });
      expect(failure).toBe("check");
      expect(report).toMatch(/attempt 2: failed\.\n\nChanged files:/u);
      expect(checkFailure).toEqual({ step: `node -e "console.log('127 failing');process.exit(127)"`, code: 127, signal: null, timedOut: false, output: "127 failing" });
    });

    it("keeps the step, the exit code and the end of both outputs, limited and without secrets", async () => {
      vi.stubEnv("SHOP_API_KEY", "synthetic-value-123");
      fakeCodex(work("cart.txt"));
      writeFileSync(join(shop, "noisy.cjs"), `
        console.log("x".repeat(9000) + " stdout-end " + process.env.SHOP_API_KEY);
        console.error("y".repeat(9000) + " stderr-end ghp_" + "a1B2".repeat(9));
        process.exit(3);
      `);
      git("add", "noisy.cjs");
      git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "noisy");
      const { checkFailure } = await perform({ check: "node --version && node noisy.cjs" });
      expect(checkFailure).toMatchObject({ step: "node noisy.cjs", code: 3 });
      expect(checkFailure?.output).toContain("stdout-end ***");
      expect(checkFailure?.output).toContain("stderr-end ***");
      expect(checkFailure?.output).not.toContain("synthetic-value");
      expect(checkFailure?.output.length).toBeLessThan(3100);
    });

    it("names the signal that ended the check", async () => {
      const processes = await vi.importActual<typeof import("node:child_process")>("node:child_process");
      const check = `node -e "console.log('started');setTimeout(() => {}, 1500)"`;
      vi.mocked(spawn).mockImplementation((program, args, options) => {
        const child = processes.spawn(program, args, options);
        if (program === check) {
          child.stdout?.once("data", () => child.kill("SIGKILL"));
        }
        return child;
      });
      fakeCodex(work("cart.txt"));
      const result = await perform({ check });
      expect(result).toMatchObject({ failure: "check", report: expect.stringContaining("attempt 2: failed."), checkFailure: { code: null, signal: "SIGKILL" } });
    });

    const limited = (check: string, checkMs: number, taskMs = 50_000) => perform({ check }, {}, taskMs, process.platform, checkMs);

    it("ends a hung check at its own limit with all it started, keeps the change and does not ask the agent again", async () => {
      const mark = join(home, "survived");
      const child = join(home, "child.cjs");
      const hung = join(home, "hung.cjs");
      writeFileSync(child, `
        process.on("SIGTERM", () => {});
        setTimeout(() => require("fs").writeFileSync(${JSON.stringify(mark)}, ""), 6000);
      `);
      writeFileSync(hung, `
        console.log("waiting for the database");
        require("child_process").spawn(process.execPath, [${JSON.stringify(child)}], { stdio: "inherit" });
        setInterval(() => {}, 1000);
      `);
      fakeCodex(work("cart.txt"));
      const result = await limited(`node "${hung}"`, 2000);
      expect(result).toMatchObject({ failure: "check-timeout", stopReason: null, checkFailure: { timedOut: true, output: "waiting for the database" } });
      expect(result.report).toMatch(/attempt 1: timed out after \d+ s and was stopped\.\n\nChanged files:\nM\tcart\.txt$/u);
      expect(result.report).not.toContain("It ran out of time");
      expect(readFileSync(join(result.place, "cart.txt"), "utf8")).toBe("new");
      expect(runs()).toBe("+");
      await new Promise((resolve) => setTimeout(resolve, 6500));
      expect(existsSync(mark)).toBe(false);
    });

    describe.each(["win32", "linux"] as const)("and leaves a program behind after its shell ended on %s", (platform) => {
      const gate = () => join(home, "gate");
      const lateOn = () => {
        const child = join(home, "child.cjs");
        const parent = join(home, "parent.cjs");
        writeFileSync(child, `
          const { existsSync, writeFileSync } = require("fs");
          setInterval(() => {
            if (!existsSync(${JSON.stringify(gate())})) return;
            if (existsSync("cart.txt") && process.argv[2] === "write") writeFileSync("cart.txt", "late");
            process.exit(0);
          }, 50);
          if (process.argv[2] === "soon") setTimeout(() => { writeFileSync("cart.txt", "late"); process.exit(0); }, 1500);
          setTimeout(() => process.exit(0), 60000);
        `);
        writeFileSync(parent, `
          const options = { detached: true, stdio: ["ignore", "inherit", "inherit"] };
          require("child_process").spawn(process.execPath, [${JSON.stringify(child)}, process.argv[2]], options).unref();
          const { existsSync } = require("fs");
          if (process.argv[3] === "fail") process.exitCode = 1;
          if (process.argv[3] === "wait") setInterval(() => existsSync(${JSON.stringify(gate())}) && process.exit(0), 50);
        `);
        return (mode: string, limitMs = 12_000, job: Partial<Job> = {}) => perform({ ...job, check: `node "${parent}" ${mode}` }, {}, 50_000, platform, limitMs);
      };
      const warning = "Whipster could not stop everything it started: a program may still run and change the files.";
      const settled = (place: string, verdict: "accept" | "reject", seal?: string) => settleChange(join(home, "runs"), shop, place, verdict, seal);

      afterEach(() => writeFileSync(gate(), ""));

      it("says so, waits until that program ended and does not accept what it wrote after the check", async () => {
        fakeCodex(work("cart.txt"));
        const { failure, report, place, seal } = await lateOn()("write");
        expect(failure).toBeNull();
        expect(report).toContain("attempt 1: passed");
        expect(report).toContain(warning);
        await expect(settled(place, "accept")).rejects.toThrow("may still run");
        await expect(settled(place, "reject")).rejects.toThrow("may still run");
        expect(await perform({ judges: true, place })).toMatchObject({ failure: "setup", report: expect.stringContaining("may still run") });
        expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
        writeFileSync(gate(), "");
        await vi.waitFor(() => expect(settled(place, "accept", seal)).rejects.toThrow("after the check passed"), { timeout: 20_000, interval: 200 });
        expect(await perform({ judges: true, place, seal: seal ?? "" })).toMatchObject({ failure: "setup", report: expect.stringContaining("after the check passed") });
        expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
        expect(readdirSync(join(home, "runs"))).toHaveLength(1);
        writeFileSync(join(place, "cart.txt"), "new");
        expect(await settled(place, "accept", seal)).toContain("not committed");
        expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("new");
      });

      it("does not accept what that program wrote while Whipster waited for its output", async () => {
        fakeCodex(work("cart.txt"));
        const { failure, place, seal } = await lateOn()("soon");
        expect(failure).toBeNull();
        expect(readFileSync(join(place, "cart.txt"), "utf8")).toBe("late");
        await expect(settled(place, "accept", seal)).rejects.toThrow("after the check passed");
        expect(await settled(place, "accept")).toContain("not committed");
      });

      it("starts no agent next to that program, neither for the second try nor after a redo", async () => {
        fakeCodex(work("cart.txt"));
        const check = lateOn();
        const first = await check("idle fail");
        expect(first).toMatchObject({ failure: "check", checkFailure: { code: 1 }, report: expect.stringContaining("attempt 1: failed.") });
        expect(first.report).toContain(warning);
        expect(runs()).toBe("+");
        const again = { place: first.place, notes: "Add prices" };
        expect(await check("idle", 12_000, again)).toMatchObject({ failure: "setup", place: first.place, report: expect.stringContaining(warning) });
        expect(runs()).toBe("+");
        writeFileSync(gate(), "");
        await vi.waitFor(async () => expect(await perform({ check: "node --version", ...again })).toMatchObject({ failure: null }), { timeout: 20_000, interval: 200 });
        expect(runs()).toBe("++");
      });

      it("keeps a worktree without changes", async () => {
        fakeCodex('console.log("nothing to do");');
        const { failure, report, place } = await lateOn()("idle");
        expect(failure).toBeNull();
        expect(report).toContain(`No files were changed. The worktree stays in ${place}`);
        expect(existsSync(place)).toBe(true);
      });

      it("says so once when the check itself ran out of time", async () => {
        fakeCodex(work("cart.txt"));
        const { failure, report } = await lateOn()("idle wait", 2000);
        expect(failure).toBe("check-timeout");
        expect(report).toMatch(/attempt 1: timed out after \d+ s\. Whipster could not stop everything/u);
        expect(report.split(warning)).toHaveLength(2);
        expect(report).not.toContain("was stopped");
      });
    });

    it("gives the check its whole limit after an agent that used most of the task limit", async () => {
      fakeCodex(`${work("cart.txt")}setTimeout(() => {}, 3000);`);
      const check = 'node -e "setTimeout(() => {}, 4000)"';
      expect(await limited(check, 6000, 6000)).toMatchObject({ failure: null, report: expect.stringContaining("attempt 1: passed") });
    });

    it("still ends an agent that uses up the task limit in its second try", async () => {
      fakeCodex(`
        import { existsSync, writeFileSync } from "node:fs";
        if (existsSync("tried")) setTimeout(() => {}, 60000);
        writeFileSync("tried", "");
        console.log("done");
      `);
      expect(await limited(never, 5000, 5000)).toMatchObject({ failure: "timeout", stopReason: "timeout", report: expect.stringContaining("It ran out of time.") });
    });

    it("never gives the check more time than the task", async () => {
      fakeCodex(work("cart.txt"));
      expect(await limited('node -e "setTimeout(() => {}, 60000)"', 50_000, 4000)).toMatchObject({ failure: "check-timeout", checkFailure: { timedOut: true } });
    });

    it("does not take a check that ends without an error only because it was stopped for a passed one", async () => {
      fakeCodex(work("cart.txt"));
      const calm = join(home, "calm.cjs");
      writeFileSync(calm, 'process.on("SIGTERM", () => process.exit(0));setInterval(() => {}, 1000);');
      expect(await limited(`node "${calm}"`, 2000)).toMatchObject({ failure: "check-timeout" });
    });

    it("tells the same command apart when it fails and when it times out", async () => {
      fakeCodex(work("cart.txt"));
      const [gate, same] = [join(home, "slow"), join(home, "same.cjs")];
      writeFileSync(same, `if (require("fs").existsSync(${JSON.stringify(gate)})) setTimeout(() => {}, 60000); else process.exit(1);`);
      const failed = await limited(`node "${same}"`, 3000);
      writeFileSync(gate, "");
      const late = await limited(`node "${same}"`, 3000);
      expect(failed).toMatchObject({ failure: "check", checkFailure: { code: 1, timedOut: false } });
      expect(late).toMatchObject({ failure: "check-timeout", checkFailure: { timedOut: true } });
    });

    it("does not start a check that needs bash on Windows without one, and does not ask the agent again", async () => {
      const check = await vi.importActual<typeof import("./check.ts")>("./check.ts");
      vi.mocked(missingBash).mockImplementationOnce((plan) => check.missingBash(plan, {}, "win32", () => false));
      fakeCodex(work("cart.txt"));
      const mark = join(home, "ran");
      const result = await perform({ check: `bash -c "touch '${mark}'"` });
      expect(result).toMatchObject({ failure: "check-not-run", report: expect.stringContaining("there is no bash on this computer") });
      expect(result.checkFailure).toMatchObject({ code: null, output: "" });
      expect(existsSync(mark)).toBe(false);
      expect(runs()).toBe("+");
    });

    describe("and has a later step that needs a missing bash on Windows", () => {
      beforeEach(async () => {
        const check = await vi.importActual<typeof import("./check.ts")>("./check.ts");
        vi.mocked(missingBash).mockImplementation((plan) => check.missingBash(plan, {}, "win32", () => false));
        fakeCodex(work("cart.txt"));
      });

      afterEach(async () => {
        const check = await vi.importActual<typeof import("./check.ts")>("./check.ts");
        vi.mocked(missingBash).mockImplementation(check.missingBash);
      });

      it("shows the failure of the first step and asks the agent again", async () => {
        const first = `node -e "console.log('expected 2 to be 3');process.exit(1)"`;
        const result = await perform({ check: `${first} && bash verify.sh` });
        expect(result).toMatchObject({ failure: "check", checkFailure: { step: first, code: 1, output: "expected 2 to be 3" } });
        expect(runs()).toBe("++");
      });

      it("stops at that step when the ones before it passed", async () => {
        const [first, second] = [join(home, "first"), join(home, "second")];
        const touch = `node -e "require('fs').writeFileSync(process.argv[1],'')"`;
        const result = await perform({ check: `${touch} "${first}" && bash -c "touch '${second}'"` });
        expect(result).toMatchObject({ failure: "check-not-run", report: expect.stringContaining("there is no bash on this computer") });
        expect(result.checkFailure).toMatchObject({ step: expect.stringMatching(/^bash -c/u), code: null, output: "" });
        expect([existsSync(first), existsSync(second)]).toEqual([true, false]);
        expect(runs()).toBe("+");
      });

      it("passes when bash is only the other way out", async () => {
        expect(await perform({ check: "node --version || bash report.sh" })).toMatchObject({ failure: null, report: expect.stringContaining("attempt 1: passed") });
      });
    });

    it.each([
      ["a command that does not exist", "whipster-no-such-tool"],
      ["a command that cannot be executed", `node -e "process.exit(126)"`],
      ["a missing Java", `node -e "console.error('ERROR: JAVA_HOME is not set');process.exit(1)"`],
      ["a setup step that failed", `npm install --no-such && ${never}`],
    ])("never sends the agent into another round after %s", async (_name, check) => {
      fakeCodex(work("cart.txt"));
      fakeAgent("npm", 'console.error("no network");process.exit(1);');
      const result = await perform({ check });
      expect(result).toMatchObject({ failure: "check-not-run", report: expect.stringContaining("attempt 1: could not run.") });
      expect(runs()).toBe("+");
    });

    it("stays failed when the agent renamed the script that the check runs", async () => {
      writeFileSync(join(shop, "check.cmd"), "exit 0\n", { mode: 0o755 });
      git("add", "check.cmd");
      git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "check");
      fakeCodex(`
        import { execFileSync } from "node:child_process";
        import { existsSync } from "node:fs";
        if (existsSync("check.cmd")) execFileSync("git", ["mv", "check.cmd", "verify.cmd"]);
        console.log("done");
      `);
      expect(await perform({ check: '"./check.cmd"' })).toMatchObject({ failure: "check", report: expect.stringContaining("attempt 2: failed.") });
    });

    it("says so when it printed nothing", async () => {
      fakeCodex(work("cart.txt"));
      expect((await perform({ check: never })).checkFailure).toMatchObject({ step: never, code: 1, output: "" });
    });

    it("can use the environment that uv made for the first try", async () => {
      fakeCodex(`
        import { existsSync, writeFileSync } from "node:fs";
        writeFileSync("cart.txt", existsSync("tried") ? "good" : "bad");
        writeFileSync("tried", "");
        console.log("done");
      `);
      fakeAgent("uv", `
        import { existsSync, mkdirSync } from "node:fs";
        if (existsSync(".venv") && !process.argv.includes("--allow-existing")) {
          console.error("A virtual environment already exists at .venv. Use --clear to replace it");
          process.exit(2);
        }
        mkdirSync(".venv", { recursive: true });
      `);
      const check = "uv venv && node -e \"process.exit(require('fs').readFileSync('cart.txt','utf8')==='good'?0:1)\"";
      expect(await perform({ check })).toMatchObject({ failure: null, report: expect.stringContaining("attempt 2: passed") });
    });

    it("is a missing report when the agent ended without one, unless the check passes", async () => {
      fakeCodex(work("cart.txt", ""));
      expect(await perform({ check: never })).toMatchObject({ failure: "no-report", stopReason: "no-report", report: expect.stringContaining("attempt 2: failed.") });
      expect(await perform({ check: "node --version" })).toMatchObject({ failure: null, stopReason: null });
    });

    it.each(["claude", "grok"] as const)("is a missing report when %s sends an empty answer", async (client) => {
      const answer = { claude: { result: "" }, grok: { type: "end", stopReason: "end_turn" } }[client];
      fakeAgent(client, work("cart.txt", `${JSON.stringify(answer)}\n`));
      expect(await perform({ client, check: never })).toMatchObject({ failure: "no-report", stopReason: "no-report" });
    });
  });

  it("links ignored folders into the worktree and never takes or removes them", GIT_TIMEOUT, async () => {
    writeFileSync(join(shop, ".gitignore"), "var/\n.venv/\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "ignore");
    mkdirSync(join(shop, "var", "prices"), { recursive: true });
    writeFileSync(join(shop, "var", "prices", "btc.csv"), "1,2");
    mkdirSync(join(shop, ".venv"));
    fakeCodex(`
      import { readFileSync, writeFileSync } from "node:fs";
      writeFileSync("cart.txt", readFileSync("var/prices/btc.csv", "utf8"));
      writeFileSync("var/prices/note.txt", "seen");
      console.log("done");
    `);
    const check = "node -e \"process.exit(require('fs').existsSync('.venv')?0:1)\"";
    const { failure, report, place } = await perform({ check, share: ["var", ".venv/"] });
    expect(failure).toBeNull();
    expect(report).toMatch(/Changed files:\nM\tcart\.txt$/u);
    expect(await settleChange(join(home, "runs"), shop, place, "accept")).toContain("not committed");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("1,2");
    expect(readdirSync(join(shop, "var", "prices")).toSorted()).toEqual(["btc.csv", "note.txt"]);
    expect(existsSync(place)).toBe(false);
    git("status", "--porcelain").split("\n").forEach((line) => expect(line).not.toMatch(/var|venv/u));
    fakeCodex('console.log("nothing");');
    expect(await perform({ check: "node -e 0", share: ["var"] })).toMatchObject({ failure: null, place: "" });
    expect(readFileSync(join(shop, "var", "prices", "btc.csv"), "utf8")).toBe("1,2");
  });

  it("does not inspect a shared link reported by Git as an ignored directory", GIT_TIMEOUT, async () => {
    writeFileSync(join(shop, ".gitignore"), "var/\n");
    commit("ignore");
    mkdirSync(join(shop, "var"));
    writeFileSync(join(shop, "var", "data.txt"), "keep");
    fakeCodex('console.log("nothing");');
    const processes = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    vi.mocked(spawn).mockImplementation((program, args, options) => {
      const child = processes.spawn(program, args, options);
      if (Array.isArray(args) && args.includes("--ignored=matching")) {
        child.stdout?.push("!! var/\0");
      }
      return child;
    });
    expect(await perform({ check: "node -e 0", share: ["var"] })).toMatchObject({ failure: null, place: "" });
    expect(spawn).toHaveBeenCalledWith(expect.anything(), expect.arrayContaining(["--ignored=matching"]), expect.anything());
    expect(opendir).not.toHaveBeenCalledWith(expect.stringMatching(/var$/u));
    expect(readFileSync(join(shop, "var", "data.txt"), "utf8")).toBe("keep");
  });

  it("links only folders that Git ignores", GIT_TIMEOUT, async () => {
    mkdirSync(join(shop, "src"));
    fakeCodex('console.log("nothing");');
    const [inside, missing] = await Promise.all(["src", "missing"].map((path) => perform({ check: "node -e 0", share: [path] })));
    expect(inside).toMatchObject({ failure: "setup", report: expect.stringContaining("share: src must be") });
    expect(missing).toMatchObject({ failure: "setup", report: expect.stringContaining("share: missing must be") });
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  it("runs commands in the real folder and writes results only where it may", GIT_TIMEOUT, async () => {
    writeFileSync(join(shop, ".gitignore"), "var/\nresults/\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "ignore");
    fakeCodex(`
      import { mkdirSync, writeFileSync } from "node:fs";
      mkdirSync("var/out/deep", { recursive: true });
      writeFileSync("var/out/deep/result.json", "{}");
      writeFileSync("cart.txt", "touched");
      console.log(process.argv.includes("sandbox_workspace_write.network_access=true") ? "with network" : "no network");
    `);
    const { failure, report, place } = await perform({ output: "var/out" });
    expect([failure, place]).toEqual([null, ""]);
    expect(report).toMatch(/^with network\n\nResults are in .+out:\ndeep\/result\.json\n\nProject files changed .+:\ncart\.txt$/su);
    fakeCodex('console.log("calm");');
    expect((await perform({ output: "var/out" })).report).not.toContain("Project files changed");
    const fresh = await Promise.all(["results", "results/"].map((output) => perform({ output })));
    expect(fresh.map(({ failure: reason }) => reason)).toEqual([null, null]);
    expect(await perform({ output: "src" })).toMatchObject({ failure: "setup", report: expect.stringContaining("output: src must be") });
    expect((await perform({ output: "res", cwd: home })).report).toMatch(/calm\n\nResults are in .+res:\n\(no files\)$/su);
  });

  it("does not hand a task with output to the next agent while the one before may still run", GIT_TIMEOUT, async () => {
    writeFileSync(join(shop, ".gitignore"), "var/\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "ignore");
    const [gate, mark] = [join(home, "gate"), join(home, "second")];
    const child = `const { existsSync } = require("node:fs"); setInterval(() => existsSync(${JSON.stringify(gate)}) && process.exit(), 50); setTimeout(() => process.exit(), 60000);`;
    fakeCodex(`
      import { spawn } from "node:child_process";
      spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref();
      console.error("You've hit your usage limit.");
      process.exitCode = 1;
    `);
    fakeAgent("claude", `import { writeFileSync } from "node:fs";writeFileSync(${JSON.stringify(mark)}, "");console.log(JSON.stringify({ result: "done" }));`);
    try {
      const first = await perform({ output: "var/out" });
      expect(first.report).toContain("usage limit");
      expect(first.failure).not.toBeNull();
      expect(await perform({ client: "claude", output: "var/out" })).toMatchObject({ failure: "setup", report: expect.stringContaining("was not started again") });
      expect(existsSync(mark)).toBe(false);
    } finally {
      writeFileSync(gate, "");
    }
    await vi.waitFor(async () => expect(await perform({ client: "claude", output: "var/out" })).toMatchObject({ failure: null }), { timeout: 20_000, interval: 200 });
    expect(existsSync(mark)).toBe(true);
  });

  it("says that files could not be compared when Git fails for another reason than a missing repository", GIT_TIMEOUT, async () => {
    const cwd = join(home, "broken");
    mkdirSync(cwd);
    writeFileSync(join(cwd, ".git"), `gitdir: ${join(home, "nowhere")}\n`);
    fakeCodex('console.log("calm");');
    const { failure, report } = await perform({ output: "res", cwd });
    expect(failure).toBeNull();
    expect(report).toContain("Could not compare the project files before and after the run");
  });

  it("fails clearly when the agent fails or the folder is not a repository", GIT_TIMEOUT, async () => {
    fakeCodex('console.error("You hit your limit\\ntokens used\\n26 386");process.exit(3);');
    expect(await perform({})).toMatchObject({ failure: "limit", stopReason: "limit", tokens: 26_386 });
    expect((await perform({ check: "npm test" })).report).toContain("hit your limit");
    expect(await perform({ check: "npm test", cwd: home })).toMatchObject({ failure: "setup", report: expect.stringContaining("not a git repository") });
  });

  it.each([
    ["a tool printed the words before another error", "HTTP 429 too many requests\nERROR: stream disconnected"],
    ["a test ended with the words", "FAIL checkout > answers too many requests"],
    ["a file is named after the words", "Error: cannot read src/rate_limit.test.ts"],
  ])("does not take a failed agent for one out of its limit when %s", async (_name, printed) => {
    const code = `console.error(${JSON.stringify(printed)});process.exit(3);`;
    const tool = join(home, "own.mjs");
    writeFileSync(tool, code);
    ["codex", "claude", "grok"].forEach((client) => fakeAgent(client, code));
    const command = [process.execPath, tool];
    const results = await Promise.all([
      perform({ client: "codex" }),
      perform({ client: "claude" }),
      perform({ client: "grok" }),
      perform({}, { codex: { read: command, run: [], edit: command, report: [] } }),
    ]);
    expect(results.map(({ failure, stopReason }) => [failure, stopReason])).toEqual(results.map(() => ["agent", null]));
  });

  it("does not take a failed check of a command of your own for a limit", async () => {
    const tool = join(home, "own.mjs");
    writeFileSync(tool, 'console.log(JSON.stringify({ tests: "fail" }));console.error("Error: too many requests");process.exitCode = 2;');
    const command = [process.execPath, tool];
    expect(await perform({}, { codex: { read: command, run: [], edit: command, report: [] } })).toMatchObject({ failure: "check", stopReason: null });
  });

  it("believes the last error of Grok, not the warnings around it", async () => {
    const send = (...events: object[]) => fakeAgent("grok", events.map((event) => `console.log(${JSON.stringify(JSON.stringify(event))});`).join("\n"));
    send(
      { type: "diagnostic", message: "Rate limit exceeded, retrying" },
      { type: "error", message: "Connection closed" },
      { type: "diagnostic", message: "Usage limit is near" },
    );
    expect(await perform({ client: "grok" })).toMatchObject({ failure: "agent", stopReason: null });
    send({ type: "error", message: "Usage limit reached" }, { type: "diagnostic", message: "Closing" });
    expect(await perform({ client: "grok" })).toMatchObject({ failure: "limit", stopReason: "limit" });
  });

  it.each([
    { name: "a warning before an error on stderr", said: "Usage limit is near", errors: "ERROR: Connection closed", stopReason: null },
    { name: "a retried limit before an error on stderr", said: "Rate limit exceeded, retrying", errors: "ERROR: Connection closed", stopReason: null },
    { name: "a retried limit before an error in plain output", said: "Rate limit exceeded, retrying", plain: "Connection closed", stopReason: null },
    { name: "a warning and nothing else", said: "Usage limit is near", stopReason: null },
    { name: "a warning before a limit on stderr", said: "Usage limit is near", errors: "HTTP 429 Too Many Requests", stopReason: "limit" },
    { name: "a reached limit before a mere warning on stderr", said: "Usage limit reached", errors: "Warning: no last message", stopReason: "limit" },
  ])("judges a failed Grok by its real error after $name", async ({ said, errors = "", plain = "", stopReason }) => {
    fakeAgent("grok", `
      console.log(${JSON.stringify(JSON.stringify({ type: "diagnostic", message: said }))});
      console.log(${JSON.stringify(plain)});
      console.error(${JSON.stringify(errors)});
      process.exitCode = 1;
    `);
    expect(await perform({ client: "grok" })).toMatchObject({ failure: stopReason ?? "agent", stopReason });
  });

  it("shows what a command of your own says about the failed check, or else how the command ended", GIT_TIMEOUT, async () => {
    vi.stubEnv("SHOP_API_KEY", "synthetic-value-123");
    const tool = join(home, "own.mjs");
    const runWith = (summary: object) => {
      writeFileSync(tool, `console.error("log says synthetic-value-123");console.log(${JSON.stringify(JSON.stringify(summary))});process.exit(2);`);
      const command = ["node", tool];
      return perform({ check: "npm test" }, { codex: { read: command, run: command, edit: command, report: [] } });
    };
    const failedCheck = { step: "npm test", code: 1, output: "1 failed with synthetic-value-123" };
    const hidden = { ...failedCheck, output: "1 failed with ***" };
    expect(await runWith({ tests: "fail", failedCheck })).toEqual({
      failure: "check", stopReason: null, tokens: null, place: "",
      report: JSON.stringify({ tests: "fail", failedCheck: hidden }),
      checkFailure: { ...hidden, signal: null, timedOut: false },
    });
    expect((await runWith({ tests: "fail" })).checkFailure).toEqual({ step: "", code: 2, signal: null, timedOut: false, output: "log says ***", byCommand: true });
    const quoted = await runWith({ tests: "fail", failedCheck: { ...failedCheck, output: 'password="abcdef second-half"' } });
    expect(quoted.checkFailure?.output).toBe('password="***"');
    expect(JSON.stringify(quoted)).not.toMatch(/abcdef|second-half/u);
  });

  it("hides secrets in the report of a built-in agent and in a report file", GIT_TIMEOUT, async () => {
    vi.stubEnv("SHOP_API_KEY", "synthetic-value-123");
    fakeCodex('console.log("used synthetic-value-123");');
    expect((await perform({})).report).toBe("used ***");
    const tool = join(home, "own.mjs");
    const file = join(home, "report.md");
    writeFileSync(file, "wrote synthetic-value-123");
    writeFileSync(tool, `console.log(${JSON.stringify(JSON.stringify({ file }))});`);
    const command = ["node", tool];
    expect((await perform({}, { codex: { read: command, run: command, edit: command, report: ["file"] } })).report).toBe("wrote ***");
  });

  it("uses the user's own command and reads the report it names", async () => {
    const tool = join(home, "own.mjs");
    const file = join(home, "report.md");
    writeFileSync(file, "From a file");
    writeFileSync(tool, 'console.log(JSON.stringify({ file: process.argv[2] }));');
    const command = [process.execPath, tool, file];
    expect((await perform({}, { codex: { read: command, run: [], edit: command, report: ["nope", "file"] } })).report).toBe("From a file");
    expect((await perform({}, { codex: { read: command, run: [], edit: command, report: ["nope"] } })).report).toContain("report.md");
    const own = { codex: { read: command, run: [], edit: command, report: [] } };
    expect(await perform({ check: "npm test", share: ["var"] }, own)).toMatchObject({ failure: "setup", report: expect.stringContaining("share: codex has its own command") });
    const missing = ["whipster-no-such-tool"];
    expect((await perform({}, { codex: { read: missing, run: [], edit: missing, report: [] } })).failure).toBe("agent");
    const summary = (value: object, code = 0) => {
      writeFileSync(tool, `console.log(${JSON.stringify(JSON.stringify(value))});process.exit(${code});`);
      return perform({}, { codex: { read: command, run: [], edit: command, report: [] } });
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

  it.each([
    { tests: "fail", failure: "check", stopReason: null },
    { tests: "not run", failure: "no-report", stopReason: "no-report" },
    { tests: "none", failure: "no-report", stopReason: "no-report" },
    { tests: undefined, failure: "no-report", stopReason: "no-report" },
    { tests: "pass", failure: null, stopReason: null },
  ])("keeps the worktree and reports failure $failure with stop reason $stopReason when a custom command exits successfully with tests=$tests", async ({ tests, failure, stopReason }) => {
    const tool = join(home, "own.mjs");
    const command = [process.execPath, tool];
    writeFileSync(tool, `console.log(${JSON.stringify(JSON.stringify({ worktree: "C:/copy", tests }))});`);
    const result = await perform({ check: "npm test" }, { codex: { read: command, run: [], edit: command, report: [] } });
    expect(result).toMatchObject({ failure, stopReason, place: "C:/copy" });
  });

  describe("a custom command that names its report file", () => {
    const VERDICT = "Looks right.\nVERDICT: ACCEPT";
    const file = () => join(home, "report.md");
    const runWith = (summary: object, job: Partial<Job> = {}) => {
      const tool = join(home, "own.mjs");
      const command = [process.execPath, tool];
      writeFileSync(tool, `console.log(${JSON.stringify(JSON.stringify({ summary: file(), ...summary }))});`);
      return perform(job, { codex: { read: command, run: command, edit: command, report: ["summary"] } });
    };
    const edit = { check: "npm test" };

    it.each([
      { content: "Fixed the cart", tests: "not run", failure: "check-not-run", stopReason: null },
      { content: "Fixed the cart", tests: "none", failure: "check", stopReason: null },
      { content: "Fixed the cart", tests: "fail", failure: "check", stopReason: null },
      { content: " \n", tests: "not run", failure: "no-report", stopReason: "no-report" },
      { content: null, tests: "not run", failure: "no-report", stopReason: "no-report" },
    ])("gives an edit with tests=$tests failure $failure and stop reason $stopReason when the file holds $content", async ({ content, tests, failure, stopReason }) => {
      if (content !== null) {
        writeFileSync(file(), content);
      }
      expect(await runWith({ worktree: "C:/copy", tests }, edit)).toMatchObject({ failure, stopReason, place: "C:/copy" });
    });

    it("keeps the stop reason the command gave when the report is missing too", async () => {
      expect(await runWith({ worktree: "C:/copy", tests: "not run", stopReason: "max-turns" }, edit)).toMatchObject({
        failure: "agent", stopReason: "max-turns", place: "C:/copy",
      });
    });

    it("ends a report that will be cut with the path of the full one, also after the list of results", async () => {
      writeFileSync(file(), "x".repeat(9000));
      const ending = `\n\nFull report: ${file()}`;
      writeFileSync(join(shop, ".gitignore"), "var/\n");
      const reports = [await runWith({}), await runWith({}, { output: "var" })];
      expect(reports.map(({ report }) => shorten(report).endsWith(ending))).toEqual([true, true]);
      expect(reports[1]?.report).toContain("Results are in");
    });

    it("returns a report that fits exactly as written", async () => {
      writeFileSync(file(), "x".repeat(8000));
      expect((await runWith({})).report).toBe("x".repeat(8000));
    });

    it("names no file when a long printed answer replaces an empty report", async () => {
      writeFileSync(file(), "");
      const { report } = await runWith({ note: "x".repeat(9000) });
      expect(report).toContain("x".repeat(9000));
      expect(report).not.toContain("Full report:");
    });

    it("leaves the verdict on the last line of a judge's long report", GIT_TIMEOUT, async () => {
      const place = join(home, "copy");
      git("worktree", "add", "-q", "--detach", place, "HEAD");
      writeFileSync(join(place, "cart.txt"), "new");
      writeFileSync(file(), `${"x".repeat(9000)}\n${VERDICT}`);
      const { failure, report } = await runWith({}, { judges: true, place });
      expect(failure).toBeNull();
      expect(verdictIn(shorten(report))).toBe("accept");
    });
  });

  it("stops the agent on request and after the time limit", async () => {
    const mark = join(home, "survived");
    fakeCodex(`
      import { writeFileSync } from "node:fs";
      writeFileSync("running", "yes");
      setTimeout(() => writeFileSync(${JSON.stringify(mark)}, ""), 2500);
    `);
    const late = await perform({}, {}, 600);
    expect(late.report).toContain("ran out of time");
    expect(late).toMatchObject({ failure: "timeout", stopReason: "timeout" });
    removeNow(join(shop, "running"));
    const finish = vi.fn<(result: JobResult) => void>();
    const stop = start(
      { ...JOB, cwd: shop },
      { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 },
      finish,
    );
    await vi.waitFor(() => expect(readFileSync(join(shop, "running"), "utf8")).toBe("yes"), 15_000);
    stop();
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1), 30_000);
    expect(finish.mock.calls[0]?.[0].failure).toBe("agent");
    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect(existsSync(mark)).toBe(false);
  });

  it("kills a group that ignores termination before it can finish its work", async () => {
    fakeCodex(`
      import { writeFileSync } from "node:fs";
      process.on("SIGTERM", () => {});
      writeFileSync("ready", "waiting");
      setTimeout(() => writeFileSync("cart.txt", "survived"), 4000);
    `);
    const finished = Promise.withResolvers<JobResult>();
    const stop = start({ ...JOB, cwd: shop }, { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 }, finished.resolve);
    await vi.waitFor(() => expect(readFileSync(join(shop, "ready"), "utf8")).toBe("waiting"), 15_000);
    stop();
    expect((await finished.promise).failure).toBe("agent");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
  });

  it("does not take an own command that was stopped for a finished run, unless its check passed", async () => {
    const tool = join(home, "own.mjs");
    const command = [process.execPath, tool];
    const runners = { codex: { read: command, run: [], edit: command, report: [] } };
    const stopped = async (job: Partial<Job>, summary: object) => {
      writeFileSync(tool, `
        import { writeFileSync } from "node:fs";
        process.on("SIGTERM", () => {
          console.log(${JSON.stringify(JSON.stringify(summary))});
          process.exit(0);
        });
        writeFileSync("ready", "waiting");
        setTimeout(() => {}, 20000);
      `);
      const finished = Promise.withResolvers<JobResult>();
      const stop = start({ ...JOB, cwd: shop, ...job }, { folder: join(home, "runs"), runners, timeoutMs: 20_000 }, finished.resolve);
      await vi.waitFor(() => expect(readFileSync(join(shop, "ready"), "utf8")).toBe("waiting"), 15_000);
      removeNow(join(shop, "ready"));
      stop();
      return (await finished.promise).failure;
    };
    expect(await stopped({}, {})).toBe("agent");
    expect(await stopped({ check: "npm test" }, {})).toBe("agent");
    const passed = await stopped({ check: "npm test" }, { worktree: "C:/copy", tests: "pass" });
    expect(passed).toBe(process.platform === "win32" ? "agent" : null);
  });

  it("does not start the agent when it is stopped while the worktree is made", GIT_TIMEOUT, async () => {
    const mark = join(home, "started");
    fakeCodex(`import { writeFileSync } from "node:fs";writeFileSync(${JSON.stringify(mark)}, "");`);
    await new Promise<JobResult>((resolve) => {
      const stop = start({ ...JOB, cwd: shop, check: "npm test" }, { folder: join(home, "runs"), runners: {}, timeoutMs: 20_000 }, resolve);
      stop();
    });
    expect(existsSync(mark)).toBe(false);
    expect(readdirSync(join(home, "runs"))).toEqual([]);
  });

  describe("a worktree after an error", GIT_TIMEOUT, () => {
    const worktrees = () => git("worktree", "list", "--porcelain").match(/^worktree /gmu)?.length;
    const hideRegistration = async () => {
      const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
      vi.mocked(existsSync).mockImplementation((path) => !/[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/u.test(String(path)) && fs.existsSync(path));
    };

    it("refuses an existing destination and preserves its files", async () => {
      const runs = join(home, "runs");
      const result = perform({ check: "npm test" });
      const [temp = ""] = readdirSync(runs);
      const copy = join(runs, temp.replace(/-temp$/u, ""));
      mkdirSync(copy);
      writeFileSync(join(copy, "mine.txt"), "mine");
      expect(await result).toMatchObject({ failure: "setup", place: "", report: expect.stringContaining(`${copy} already exists`) });
      expect(readFileSync(join(copy, "mine.txt"), "utf8")).toBe("mine");
      expect(worktrees()).toBe(1);
    });

    it("cleans up a partial checkout when Git loses its worktree registration during setup", async () => {
      await breakCheckout(`
        renameSync(execFileSync(program, ["rev-parse", "--absolute-git-dir"], { encoding: "utf8" }).trim(), "registration");
        console.error("lost registration");
      `);
      expect(await perform({ check: "npm test" })).toMatchObject({ failure: "setup", place: "", report: expect.stringContaining("lost registration") });
      expect(readdirSync(join(home, "runs"))).toEqual([]);
      expect(worktrees()).toBe(1);
    });

    it("removes only the failed checkout when another worktree is temporarily missing", async () => {
      const other = join(home, "other");
      git("worktree", "add", "-q", "--detach", other, "HEAD");
      renameSync(other, join(home, "offline"));
      const before = git("worktree", "list", "--porcelain");
      await breakCheckout('renameSync(".git", "broken");console.error("broken checkout");');
      expect(await perform({ check: "npm test" })).toMatchObject({ failure: "setup", place: "", report: expect.stringContaining("broken checkout") });
      expect(readdirSync(join(home, "runs"))).toEqual([]);
      expect(git("worktree", "list", "--porcelain")).toBe(before);
    });

    it("is removed when Git could not finish making it", async () => {
      await breakCheckout("");
      expect(await perform({ check: "npm test" })).toMatchObject({ failure: "setup", place: "" });
      expect(readdirSync(join(home, "runs"))).toEqual([]);
      expect(worktrees()).toBe(1);
    });

    it("stays on Windows when a link in the unfinished checkout cannot be taken out", async () => {
      await breakCheckout(`
        const { symlinkSync } = await import("node:fs");
        symlinkSync(${JSON.stringify(shop)}, "linked", "junction");
        console.error("broken checkout");
      `);
      vi.mocked(unlink).mockRejectedValueOnce(new Error("EBUSY"));
      const { failure, report } = await performOnWindows({ check: "npm test" });
      const [copy = ""] = readdirSync(join(home, "runs"));
      expect(failure).toBe("setup");
      expect(report).toContain(`broken checkout The worktree stays in ${join(home, "runs", copy)}`);
      expect(lstatSync(join(home, "runs", copy, "linked")).isSymbolicLink()).toBe(true);
      expect(worktrees()).toBe(2);
    });

    it("is removed when the agent could not be started in it", async () => {
      const places: string[] = [];
      const { failure, place } = await new Promise<JobResult>((resolve) => {
        start({ ...JOB, cwd: shop, check: "npm test" }, { folder: join(home, "runs"), runners: {}, timeoutMs: 50_000 }, resolve, (next) => {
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

    it("keeps a file written before cleanup when the agent cannot start", async () => {
      const folder = join(home, "runs");
      const { failure, place } = await new Promise<JobResult>((resolve) => {
        start({ ...JOB, cwd: shop, check: "npm test" }, { folder, runners: {}, timeoutMs: 50_000 }, resolve, (next) => {
          if (next !== "") {
            writeFileSync(join(next, "late.txt"), "late work");
            mkdirSync(`${next}.md`);
          }
        });
      });
      expect(failure).toBe("setup");
      expect(readFileSync(join(place, "late.txt"), "utf8")).toBe("late work");
      expect(worktrees()).toBe(2);
    });

    it("reports the retained folder without failing the job when its contents cannot be listed after Git removal fails", async () => {
      fakeCodex('console.log("nothing to do");');
      const folder = join(home, "runs");
      await hideRegistration();
      const result = await new Promise<JobResult>((resolve) => {
        start({ ...JOB, cwd: shop, check: "node --version" }, { folder, runners: {}, timeoutMs: 50_000 }, resolve, (next) => {
          if (next !== "") {
            git("worktree", "lock", next);
            vi.mocked(readdirSync).mockImplementationOnce(() => {
              writeFileSync(join(next, "late.txt"), "late work");
              throw new Error("EPERM");
            });
          }
        });
      });
      expect(result).toMatchObject({ failure: null, report: expect.stringContaining("No files were changed.") });
      expect(readFileSync(join(result.place, "cart.txt"), "utf8")).toBe("old");
      expect(readFileSync(join(result.place, "late.txt"), "utf8")).toBe("late work");
      expect(worktrees()).toBe(2);
    });

    it("keeps and reports a late result when a child writes after the folder looked empty", async () => {
      fakeCodex('console.log("nothing to do");');
      const folder = join(home, "runs");
      let copy = "";
      await hideRegistration();
      const result = await new Promise<JobResult>((resolve) => {
        start({ ...JOB, cwd: shop, check: "node --version" }, { folder, runners: {}, timeoutMs: 50_000 }, resolve, (next) => {
          if (next !== "") {
            copy = next;
            git("worktree", "lock", next);
            vi.mocked(readdirSync).mockImplementationOnce(() => {
              renameSync(next, join(home, "checkout"));
              mkdirSync(next);
              writeFileSync(join(next, "late.txt"), "late work");
              return [];
            });
          }
        });
      });
      expect(result).toMatchObject({ failure: null, place: copy, report: expect.stringContaining("No files were changed.") });
      expect(readFileSync(join(copy, "late.txt"), "utf8")).toBe("late work");
    });

    it("is removed when a program still holds its folder for a moment", async () => {
      fakeCodex(`
        import { spawn } from "node:child_process";
        const hold = \`
          const { existsSync } = require("node:fs");
          const watch = setInterval(() => {
            if (existsSync(".git")) return;
            clearInterval(watch);
            setTimeout(() => {}, 700);
          }, 20);
          setTimeout(() => process.exit(), 60000).unref();
        \`;
        spawn(process.execPath, ["-e", hold], { detached: true, stdio: "ignore" }).unref();
      `);
      expect(await perform({ check: "node --version" })).toMatchObject({ failure: null, place: "" });
      expect(readdirSync(join(home, "runs"))).toEqual([]);
      expect(worktrees()).toBe(1);
    });
  });

  describe("a finished change", GIT_TIMEOUT, () => {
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
      mkdirSync(join(shop, ".git", "info"), { recursive: true });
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

    it("applies a same-size edit when the file and index share a timestamp", async () => {
      git("config", "core.trustctime", "false");
      git("config", "core.checkStat", "minimal");
      const place = join(home, "runs", "copy");
      git("worktree", "add", "--detach", place, "HEAD");
      const cart = join(place, "cart.txt");
      const index = git("-C", place, "rev-parse", "--path-format=absolute", "--git-path", "index").trim();
      const second = 1_700_000_000;
      utimesSync(cart, second, second);
      git("-C", place, "update-index", "--refresh");
      utimesSync(index, second, second);
      writeFileSync(cart, "1,2");
      utimesSync(cart, second, second);

      expect(git("-C", place, "diff-files", "--name-status").trim()).toBe("M\tcart.txt");
      expect(await settle(place, "accept")).toContain("not committed");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("1,2");
      expect(existsSync(place)).toBe(false);
    });

    it("keeps the worktree and refuses acceptance when the agent's edit was reverted", async () => {
      const place = join(home, "runs", "copy");
      git("worktree", "add", "--detach", place, "HEAD");
      writeFileSync(join(place, "cart.txt"), "changed");
      git("-C", place, "restore", "cart.txt");

      await expect(settle(place, "accept")).rejects.toThrow("no changes to apply");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
      expect(readFileSync(join(place, "cart.txt"), "utf8")).toBe("old");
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
      await removeHome(join(place, "late.txt"));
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

  describe("work that a stopped run left unfinished", GIT_TIMEOUT, () => {
    const check = "node -e \"process.exit(require('fs').readFileSync('cart.txt','utf8')==='half and rest'?0:1)\"";
    const runs = () => join(home, "runs");
    const copies = () => git("worktree", "list", "--porcelain").match(/^worktree /gmu)?.length;
    const half = 'import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "half");writeFileSync("menu.txt", "menu");';
    const rest = `
      import { appendFileSync, readFileSync } from "node:fs";
      const brief = readFileSync(0, "utf8");
      if (readFileSync("cart.txt", "utf8") === "half") appendFileSync("cart.txt", " and rest");
      console.log(brief);
    `;
    const stopped = async (cwd = shop) => {
      fakeCodex(`${half}console.error("You hit your limit");process.exitCode = 1;`);
      const result = await perform({ check, cwd });
      expect(result).toMatchObject({ failure: "limit", place: expect.stringContaining(runs()) });
      return result.place;
    };

    it("is continued in the same worktree, reviewed first and checked in full", async () => {
      const place = await stopped();
      fakeCodex(rest);
      const result = await perform({ check, place, unfinished: true });
      expect(result).toMatchObject({ failure: null, place });
      expect(result.report).toContain("The work in this folder is unfinished. An earlier run");
      expect(result.report).toContain("attempt 1: passed");
      expect(result.report).toContain("M\tcart.txt\nA\tmenu.txt");
      expect(copies()).toBe(2);
      expect(await settleChange(runs(), shop, place, "accept")).toContain("not committed");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("half and rest");
      expect(readdirSync(runs())).toEqual([]);
    });

    it("does not pass when the next agent adds nothing and the check fails", async () => {
      const place = await stopped();
      fakeCodex('console.log("looks finished");');
      expect(await perform({ check, place, unfinished: true })).toMatchObject({ failure: "check", place });
    });

    it("is continued after a timeout with the notes", async () => {
      fakeCodex(`${half}setTimeout(() => {}, 60000);`);
      const late = await perform({ check }, {}, 4000);
      expect(late).toMatchObject({ failure: "timeout", place: expect.stringContaining(runs()) });
      fakeCodex(rest);
      const result = await perform({ check, place: late.place, notes: "Add the rest", unfinished: true });
      expect(result).toMatchObject({ failure: null, place: late.place });
      expect(result.report).toContain("these notes:\nAdd the rest\n\nThe work in this folder is unfinished.");
      expect(copies()).toBe(2);
    });

    it.each([
      ["is gone", (place: string) => removeNow(place)],
      ["lost its link to the repository", (place: string) => removeNow(join(place, ".git"))],
      ["has a broken index", (place: string) => writeFileSync(git("-C", place, "rev-parse", "--path-format=absolute", "--git-path", "index").trim(), "broken")],
      ["belongs to another repository", (place: string) => {
        removeNow(join(place, ".git"));
        git("init", "-q", "--template=", place);
      }],
    ])("gives way to a clean start when its worktree %s", async (_name, spoil) => {
      const place = await stopped();
      spoil(place);
      fakeCodex('import { readFileSync, writeFileSync } from "node:fs";const was = readFileSync("cart.txt", "utf8");writeFileSync("cart.txt", "half and rest");console.log("was", was, readFileSync(0, "utf8"));');
      const places: string[] = [];
      const result = await new Promise<JobResult>((resolve) => {
        start({ ...JOB, cwd: shop, check, place, unfinished: true }, { folder: runs(), runners: {}, timeoutMs: 50_000 }, resolve, (next) => places.push(next));
      });
      expect(result.failure).toBeNull();
      expect(result.place).not.toBe(place);
      expect(places).toEqual([result.place]);
      expect(result.report).toContain("was old");
      expect(result.report).not.toContain("unfinished");
      expect(result.report.includes(`The worktree stays in ${place}`)).toBe(existsSync(place));
    });

    it("gives way to a clean start with its notes when the folder of the task or a shared link cannot be used", async () => {
      const cwd = join(shop, "app");
      mkdirSync(join(cwd, "var"), { recursive: true });
      writeFileSync(join(cwd, "cart.txt"), "old");
      writeFileSync(join(shop, ".gitignore"), "var/\n");
      commit("app");
      const again = async (place: string, share: readonly string[] = []) =>
        perform({ check: "node --version", cwd, place, notes: "Add prices", unfinished: true, share });
      const first = await stopped(cwd);
      removeNow(join(first, "app"));
      const second = await stopped(cwd);
      mkdirSync(join(second, "app", "var"));
      fakeCodex('import { readFileSync, writeFileSync } from "node:fs";writeFileSync("added.txt", "new");console.log(readFileSync(0, "utf8"));');
      for (const result of [await again(first), await again(second, ["var"])]) {
        expect(result.failure).toBeNull();
        expect([first, second]).not.toContain(result.place);
        expect(result.report).toContain("An earlier attempt is no longer available. It was sent back with these notes:\nAdd prices");
      }
    });

    describe("and cannot be continued", () => {
      const again = async (extra: Partial<Job>, timeoutMs = 50_000) => {
        const places: string[] = [];
        const result = await new Promise<JobResult>((resolve) => {
          start({ ...JOB, cwd: shop, check, ...extra }, { folder: runs(), runners: {}, timeoutMs }, resolve, (next) => places.push(next));
        });
        return { result, places };
      };

      it.each([
        ["after a limit", { unfinished: true }],
        ["after a timeout with notes", { unfinished: true, notes: "Add prices" }],
        ["in an ordinary correction", { notes: "Add prices" }],
      ])("is still named when the new run cannot be prepared %s", async (_name, extra) => {
        writeFileSync(join(shop, "var"), "a file in the last commit");
        writeFileSync(join(shop, ".gitignore"), "var/\n");
        commit("var");
        const place = await stopped();
        git("rm", "-q", "var");
        mkdirSync(join(shop, "var"));
        const { result, places } = await again({ place, share: ["var"], ...extra });
        expect(result).toMatchObject({ failure: "setup", place, report: expect.stringContaining(`The worktree stays in ${place}`) });
        expect(places).toEqual([expect.stringContaining(runs()), place]);
        expect(readFileSync(join(place, "cart.txt"), "utf8")).toBe("half");
        expect(copies()).toBe(2);
      });

      it("is named next to the new worktree when that one fails with work in it", async () => {
        const place = await stopped();
        writeFileSync(git("-C", place, "rev-parse", "--path-format=absolute", "--git-path", "index").trim(), "broken");
        fakeCodex('import { rmSync, writeFileSync } from "node:fs";writeFileSync("cart.txt", "half and rest");rmSync(".git");');
        const { result, places } = await again({ place, unfinished: true });
        expect(result).toMatchObject({ failure: "setup", place: places[0], report: expect.stringContaining(`The worktree stays in ${place}`) });
        expect(result.place).not.toBe(place);
        expect(places).toHaveLength(1);
      });

      it("is named when the new run is stopped", async () => {
        const place = await stopped();
        writeFileSync(git("-C", place, "rev-parse", "--path-format=absolute", "--git-path", "index").trim(), "broken");
        fakeCodex(`${half}setTimeout(() => {}, 60000);`);
        const { result } = await again({ place, unfinished: true }, 4000);
        expect(result).toMatchObject({ failure: "timeout", report: expect.stringContaining(`The worktree stays in ${place}`) });
      });

      it("is named without the new worktree when that one was removed unchanged", async () => {
        const place = await stopped();
        writeFileSync(git("-C", place, "rev-parse", "--path-format=absolute", "--git-path", "index").trim(), "broken");
        fakeCodex("process.exitCode = 1;");
        const { result, places } = await again({ place, unfinished: true, notes: "Add prices" });
        expect(result).toMatchObject({ failure: "agent", place: "", report: expect.stringContaining(`The worktree stays in ${place}`) });
        expect(places).toEqual([expect.stringContaining(runs()), ""]);
      });
    });

    it("leaves no worktree when the next agent takes everything back and fails", async () => {
      const place = await stopped();
      fakeCodex('import { rmSync, writeFileSync } from "node:fs";writeFileSync("cart.txt", "old");rmSync("menu.txt");process.exitCode = 1;');
      expect(await perform({ check, place, unfinished: true })).toMatchObject({ failure: "agent", place: "" });
      expect(copies()).toBe(1);
      expect(readdirSync(runs())).toEqual([]);
    });
  });

  describe("a worktree prepared before the agent", GIT_TIMEOUT, () => {
    const runs = () => join(home, "runs");
    const logOf = (name: string) => (existsSync(join(home, name)) ? readFileSync(join(home, name), "utf8") : "");
    const copies = () => git("worktree", "list", "--porcelain").match(/^worktree /gmu)?.length;
    const check = "node -e \"process.exit(require('fs').readFileSync('cart.txt','utf8')==='good'?0:1)\"";
    const script = (code: string) => {
      const file = join(home, "prepare.cjs");
      writeFileSync(file, `const fs = require("fs");fs.appendFileSync(${JSON.stringify(join(home, "prepare.log"))}, "+");${code}`);
      return `node "${file}"`;
    };
    const install = 'fs.mkdirSync("tools", { recursive: true });fs.writeFileSync("tools/ready", String(process.env.WHIPSTER_RUN_TOKEN));';
    const agent = (code: string) =>
      fakeCodex(`
        import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
        appendFileSync(${JSON.stringify(join(home, "agent.log"))}, "+");
        const tools = existsSync("tools/ready") ? readFileSync("tools/ready", "utf8") : "missing";
        const price = existsSync("var/price") ? readFileSync("var/price", "utf8") : "missing";
        ${code}
      `);

    beforeEach(() => {
      mkdirSync(join(shop, "app"));
      writeFileSync(join(shop, "app", "cart.txt"), "old");
      writeFileSync(join(shop, ".gitignore"), "tools/\nvar/\n");
      commit("app");
      agent('writeFileSync("cart.txt", "good");console.log("done");');
    });

    it("is ready in the folder of the task for both tries, and only the work of the agent is in the change", async () => {
      agent('const was = readFileSync("cart.txt", "utf8");writeFileSync("cart.txt", was === "old" ? "bad" : "good");console.log("tools", tools, "price", price, readFileSync(0, "utf8"));');
      mkdirSync(join(shop, "app", "var"));
      writeFileSync(join(shop, "app", "var", "price"), "1");
      const prepare = script(`${install}if (fs.existsSync("var")) process.exit(1);`);
      const result = await perform({ check, prepare, cwd: join(shop, "app"), share: ["var"], token: "run-token" });
      expect(result).toMatchObject({ failure: null, report: expect.stringContaining("attempt 2: passed") });
      expect(result.report).toContain("tools undefined price 1");
      expect(result.report).toContain(`Whipster prepared it with: ${prepare}`);
      expect(result.report).toMatch(/Changed files:\nM\tapp\/cart\.txt$/u);
      expect([logOf("prepare.log"), logOf("agent.log")]).toEqual(["+", "++"]);
    });

    it("is not prepared again after a redo or for the next agent after a limit, but again when it is made anew", async () => {
      const prepare = script(install);
      agent('writeFileSync("cart.txt", "half");console.error("You hit your limit");process.exitCode = 1;');
      const { failure, place } = await perform({ check, prepare });
      expect(failure).toBe("limit");
      agent('writeFileSync("cart.txt", "good");console.log("tools", tools);');
      const next = await perform({ check, prepare, place, unfinished: true });
      expect(next).toMatchObject({ failure: null, place, report: expect.stringContaining("tools undefined") });
      expect(await perform({ check, prepare, place, notes: "Add prices" })).toMatchObject({ failure: null, place });
      expect(logOf("prepare.log")).toBe("+");
      removeNow(place);
      const anew = await perform({ check, prepare, place, notes: "Add prices" });
      expect(anew).toMatchObject({ failure: null, report: expect.stringContaining("tools undefined") });
      expect(anew.place).not.toBe(place);
      expect(logOf("prepare.log")).toBe("++");
    });

    const refused = async (job: Partial<Job>, checkMs = 50_000) => {
      const places: string[] = [];
      const result = await new Promise<JobResult>((resolve) => {
        const options = { folder: runs(), runners: {}, timeoutMs: 50_000, checkTimeoutMs: checkMs };
        start({ ...JOB, cwd: shop, check, ...job }, options, resolve, (next, isPreparing) => isPreparing === true || places.push(next));
      });
      expect(result).toMatchObject({ failure: "setup", stopReason: null, tokens: null, report: expect.stringContaining("so no agent was started") });
      expect(logOf("agent.log")).toBe("");
      expect(places).toEqual([]);
      return result;
    };

    it("starts no agent when the command fails, and shows the end of its output without secrets", async () => {
      vi.stubEnv("SHOP_API_KEY", "synthetic-value-123");
      const prepare = `node --version && ${script('console.log("x".repeat(9000));console.error("no registry", process.env.SHOP_API_KEY);process.exit(3);')}`;
      const { report, place, checkFailure } = await refused({ prepare: `${prepare} synthetic-value-123` });
      expect(report).toBe(`The worktree could not be prepared, so no agent was started. Prepare command "${prepare} ***": failed.`);
      expect(JSON.stringify(checkFailure)).not.toContain("synthetic-value-123");
      expect(checkFailure).toMatchObject({ code: 3, timedOut: false, output: expect.stringContaining("no registry ***") });
      expect(checkFailure?.step).toContain("prepare.cjs");
      expect(checkFailure?.output.length).toBeLessThan(3100);
      expect([place, copies(), readdirSync(runs())]).toEqual(["", 1, []]);
    });

    it("starts no agent when the command runs out of its own time", async () => {
      const { report, checkFailure } = await refused({ prepare: script('console.log("waiting");setInterval(() => {}, 1000);') }, 2000);
      expect(report).toMatch(/timed out after \d+ s and was stopped\.$/u);
      expect(report).not.toContain("It ran out of time");
      expect(checkFailure).toMatchObject({ timedOut: true, output: "waiting" });
      expect(copies()).toBe(1);
    });

    it("does not count the time of the command against the agent", async () => {
      agent('writeFileSync("cart.txt", "good");setTimeout(() => console.log("done"), 3000);');
      expect(await perform({ check, prepare: script("setTimeout(() => {}, 4000);") }, {}, 6000)).toMatchObject({ failure: null });
    });

    it.each([
      ["changes a tracked file", 'fs.writeFileSync("cart.txt", "good");', "M\tcart.txt"],
      ["adds a file that Git does not ignore", 'fs.writeFileSync("lock.json", "{}");', "A\tlock.json"],
      ["leaves a change only in the Git index", `
        fs.writeFileSync("cart.txt", "good");
        require("child_process").execFileSync("git", ["add", "cart.txt"]);
        fs.writeFileSync("cart.txt", "old");
      `, "M\tcart.txt"],
    ])("starts no agent when the command %s, and names it", async (_name, code, file) => {
      const { report, place, checkFailure } = await refused({ prepare: script(install + code) });
      expect(report).toContain("ended without an error.");
      expect(report.endsWith(`or let Git ignore them:\n${file}`)).toBe(true);
      expect(checkFailure).toBeUndefined();
      expect([place, copies(), readdirSync(runs())]).toEqual(["", 1, []]);
    });

    it("cannot change the real data of a shared folder, also when it fails", async () => {
      mkdirSync(join(shop, "var"));
      writeFileSync(join(shop, "var", "price"), "1");
      await refused({ prepare: script('fs.rmSync("var/price", { force: true });process.exit(1);'), share: ["var"] });
      expect(readFileSync(join(shop, "var", "price"), "utf8")).toBe("1");
    });

    it.each([
      ["a folder", "var", 'fs.mkdirSync("var");'],
      ["a link", "var", `fs.symlinkSync(__dirname, "var", "${LINK_TYPE}");`],
      ["a file on the way", "tools/data", 'fs.writeFileSync("tools", "");'],
      ["a link on the way", "tools/data", `fs.symlinkSync(__dirname, "tools", "${LINK_TYPE}");`],
    ])("starts no agent when the command made %s at the path of a shared folder", async (_name, path, code) => {
      writeFileSync(join(shop, ".gitignore"), "tools\nvar\n");
      commit("ignore");
      mkdirSync(join(shop, path), { recursive: true });
      writeFileSync(join(shop, path, "price"), "1");
      const { report, place, checkFailure } = await refused({ prepare: script(code), share: [path] });
      expect(report).toContain(`something is already at ${path} in the worktree after this command`);
      expect(checkFailure).toBeUndefined();
      expect([place, copies(), readdirSync(runs())]).toEqual(["", 1, []]);
      expect(readFileSync(join(shop, path, "price"), "utf8")).toBe("1");
      expect(existsSync(join(home, "prepare.log"))).toBe(true);
    });

    it("links a shared folder into a folder that the command made", async () => {
      mkdirSync(join(shop, "tools", "data"), { recursive: true });
      expect(await perform({ check, prepare: script(install), share: ["tools/data"] })).toMatchObject({ failure: null });
    });

    it("throws the worktree away when the command broke its Git data", async () => {
      expect(await perform({ check, prepare: script('fs.writeFileSync(".git", "broken");') })).toMatchObject({ failure: "setup", place: "" });
      expect([logOf("agent.log"), copies(), readdirSync(runs())]).toEqual(["", 1, []]);
    });

    it("is told of before the command starts, and the next start of Whipster clears a half-prepared worktree", async () => {
      const [ready, gate] = [join(home, "ready"), join(home, "gate")];
      const mark = join(home, "mark.json");
      const code = `fs.copyFileSync(process.cwd() + ".json", ${JSON.stringify(mark)});fs.writeFileSync(${JSON.stringify(ready)}, "");
        setInterval(() => fs.existsSync(${JSON.stringify(gate)}) && process.exit(0), 50);`;
      const onPlace = vi.fn<(place: string, isPreparing?: boolean) => void>();
      const ended = Promise.withResolvers<JobResult>();
      start({ ...JOB, cwd: shop, check, prepare: script(code) }, { folder: runs(), runners: {}, timeoutMs: 50_000 }, ended.resolve, onPlace);
      await vi.waitFor(() => expect(existsSync(ready)).toBe(true), { timeout: 30_000 });
      const copy = onPlace.mock.calls[0]?.[0] ?? "";
      expect(onPlace.mock.calls).toEqual([[copy, true]]);
      writeFileSync(gate, "");
      expect(await ended.promise).toMatchObject({ failure: null, place: copy });
      expect(onPlace.mock.calls).toEqual([[copy, true], [copy, false]]);
      await clearCommitCopies(runs());
      expect(readFileSync(join(copy, "cart.txt"), "utf8")).toBe("good");
      writeFileSync(`${copy}.json`, readFileSync(mark));
      await clearCommitCopies(runs());
      expect([copies(), readdirSync(runs())]).toEqual([1, []]);
    });

    it("starts no agent next to a program that the command left behind, and keeps the worktree", async () => {
      const gate = join(home, "gate");
      const child = join(home, "child.cjs");
      writeFileSync(child, `setInterval(() => require("fs").existsSync(${JSON.stringify(gate)}) && process.exit(0), 50);setTimeout(() => process.exit(0), 60000);`);
      const options = '{ detached: true, stdio: ["ignore", "inherit", "inherit"] }';
      const prepare = script(`require("child_process").spawn(process.execPath, [${JSON.stringify(child)}], ${options}).unref();`);
      try {
        const { report, place } = await refused({ prepare });
        expect(report).toContain("Whipster could not stop everything it started: a program may still run and change the files.");
        expect(report).toContain(`The worktree stays in ${runs()}`);
        expect([place, copies()]).toEqual(["", 2]);
      } finally {
        writeFileSync(gate, "");
      }
    });

    it("says why when the command needs a bash that Windows does not have", async () => {
      const steps = await vi.importActual<typeof import("./check.ts")>("./check.ts");
      vi.mocked(missingBash).mockImplementationOnce((plan) => steps.missingBash(plan, {}, "win32", () => false));
      const { report, checkFailure } = await refused({ prepare: "bash install.sh" });
      expect(report).toContain("could not run. The step \"bash install.sh\" needs bash, but there is no bash on this computer");
      expect(checkFailure).toMatchObject({ step: "bash install.sh", code: null });
    });

    it("keeps the earlier work when a new worktree cannot be prepared", async () => {
      agent('writeFileSync("cart.txt", "half");console.error("You hit your limit");process.exitCode = 1;');
      const { place } = await perform({ check });
      removeNow(join(home, "agent.log"));
      writeFileSync(git("-C", place, "rev-parse", "--path-format=absolute", "--git-path", "index").trim(), "broken");
      const result = await refused({ prepare: script("process.exit(1);"), place, unfinished: true });
      expect(result).toMatchObject({ place, report: expect.stringContaining(`The earlier work is untouched. The worktree stays in ${place}`) });
      expect(readFileSync(join(place, "cart.txt"), "utf8")).toBe("half");
    });

    it("starts no agent and leaves no worktree when the task is stopped meanwhile", async () => {
      const ended = Promise.withResolvers<JobResult>();
      const prepare = script("setInterval(() => {}, 1000);");
      const stop = start({ ...JOB, cwd: shop, check, prepare }, { folder: runs(), runners: {}, timeoutMs: 50_000 }, ended.resolve);
      await vi.waitFor(() => expect(logOf("prepare.log")).toBe("+"), { timeout: 30_000 });
      stop();
      expect(await ended.promise).toMatchObject({ failure: "setup", place: "" });
      expect([logOf("agent.log"), copies()]).toEqual(["", 1]);
    });

    it("waits for a free place like a check", async () => {
      const [gate, log] = [join(home, "gate"), join(home, "prepare.log")];
      const prepare = script(`setInterval(() => {
        if (!fs.existsSync(${JSON.stringify(gate)})) return;
        fs.appendFileSync(${JSON.stringify(log)}, "-");
        process.exit(0);
      }, 50);`);
      const all = [1, 2, 3].map(() => perform({ check, prepare }));
      await vi.waitFor(() => expect(logOf("prepare.log")).toBe("++"), { timeout: 60_000 });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      expect(logOf("prepare.log")).toBe("++");
      writeFileSync(gate, "");
      expect((await Promise.all(all)).map(({ failure }) => failure)).toEqual([null, null, null]);
    });

    it("is not promised to a command of the user's own", async () => {
      const own = { read: ["node"], run: [], edit: ["node"], report: [] };
      expect(await perform({ check, prepare: "npm ci" }, { codex: own })).toMatchObject({ failure: "setup", report: expect.stringContaining("prepare: codex has its own command") });
    });
  });

  describe("a hostile or unlucky project", GIT_TIMEOUT, () => {
    const check = "node --version";
    const runs = () => join(home, "runs");
    const settle = (place: string, verdict: "accept" | "reject") => settleChange(runs(), shop, place, verdict);

    it("keeps Windows from starting a program of the project for agents, judges and Git, but not for checks", async () => {
      vi.stubEnv("NoDefaultCurrentDirectoryInExePath", undefined);
      const name = "process.env.NoDefaultCurrentDirectoryInExePath";
      const seen = join(home, "check.txt");
      const script = join(home, "check.cjs");
      writeFileSync(script, `require("fs").writeFileSync(${JSON.stringify(seen)}, String(${name}));`);
      fakeCodex(`import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "new");console.log("saw", ${name});`);
      const { report, place } = await perform({ check: `node "${script}"` });
      expect(report).toContain("saw 1");
      expect(readFileSync(seen, "utf8")).toBe("undefined");
      expect((await perform({ judges: true, place })).report).toBe("saw 1");
      const calls = vi.mocked(spawn).mock.calls.filter(([, args]) => Array.isArray(args));
      expect(calls.length).toBeGreaterThan(5);
      calls.forEach(([, , options]) => expect(options.env).toMatchObject({ NoDefaultCurrentDirectoryInExePath: "1" }));
    });

    it("finds programs on Windows only in full folders of PATH and in the system folder", () => {
      const env = { Path: String.raw`.;tools;;"C:\Program Files\Git\cmd";D:\bin`, SystemRoot: String.raw`D:\Windows` };
      const find = (program: string, ...files: string[]) => programOf(program, env, "win32", (file) => files.includes(file));
      const own = [String.raw`.\git.exe`, "git.exe", String.raw`tools\git.exe`];
      expect(find("git", ...own, String.raw`C:\Program Files\Git\cmd\git.exe`)).toBe(String.raw`C:\Program Files\Git\cmd\git.exe`);
      expect(find("node.exe", String.raw`D:\bin\node.exe`)).toBe(String.raw`D:\bin\node.exe`);
      expect(find("git", ...own)).toBeNull();
      expect(find(String.raw`C:\tools\run.exe`)).toBe(String.raw`C:\tools\run.exe`);
      expect(programOf("git", {}, "win32", () => true)).toBeNull();
      expect(programOf("git", env, "linux", () => false)).toBe("git");
      expect(shellOf({ ComSpec: String.raw`C:\Windows\System32\cmd.exe` }, "win32")).toBe(String.raw`C:\Windows\System32\cmd.exe`);
      expect(shellOf({ ...env, ComSpec: "cmd.exe" }, "win32")).toBe(String.raw`D:\Windows\System32\cmd.exe`);
      expect(shellOf(env, "linux")).toBe(true);
      expect(systemProgram("taskkill", {})).toBe(String.raw`C:\Windows\System32\taskkill.exe`);
    });

    it("takes a patch that fits whatever the project sets for its diffs", async () => {
      const script = join(home, "convert.mjs");
      writeFileSync(script, 'console.log("converted");');
      const command = `node "${script.replaceAll("\\", "/")}"`;
      mkdirSync(join(shop, ".git", "info"), { recursive: true });
      writeFileSync(join(shop, ".git", "info", "attributes"), "cart.txt diff=cart\n");
      git("config", "diff.cart.textconv", command);
      git("config", "diff.external", command);
      git("config", "diff.noprefix", "true");
      fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "new");');
      const { place } = await perform({ check });
      fakeCodex("process.stdin.pipe(process.stdout);");
      const { report } = await perform({ judges: true, place });
      expect(report).toContain("--- a/cart.txt\n+++ b/cart.txt");
      expect(report).toContain("+new");
      expect(report).not.toContain("converted");
      expect(await settle(place, "accept")).toContain("not committed");
      expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("new");
    });

    it("runs neither hooks nor the file monitor of the repository in its own Git calls", async () => {
      const mark = join(home, "hooked");
      const script = `#!/bin/sh\necho ran >> "${mark.replaceAll("\\", "/")}"\n`;
      const monitor = join(home, "monitor.sh");
      mkdirSync(join(shop, ".git", "hooks"), { recursive: true });
      writeFileSync(join(shop, ".git", "hooks", "post-checkout"), script, { mode: 0o755 });
      writeFileSync(monitor, script, { mode: 0o755 });
      mkdirSync(join(home, "no-hooks"));
      writeFileSync(join(home, "no-hooks", "post-checkout"), script, { mode: 0o755 });
      const useMonitor = () => vi.stubEnv("GIT_CONFIG_VALUE_2", monitor.replaceAll("\\", "/"));
      useMonitor();
      fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "new");');
      const { place } = await perform({ check });
      fakeCodex('console.log("VERDICT: accept");');
      await perform({ judges: true, place });
      expect(await settle(place, "accept")).toContain("not committed");
      expect(existsSync(mark)).toBe(false);
      expect(readdirSync(join(home, "no-hooks"))).toEqual(["post-checkout"]);
      expect(readdirSync(home).filter((name) => name.startsWith("no-hooks-"))).toHaveLength(1);
      git("status");
      expect(readFileSync(mark, "utf8")).toContain("ran");
      vi.stubEnv("GIT_CONFIG_VALUE_2", "false");
      removeNow(mark);
      git("checkout", "-q", "--detach");
      expect(readFileSync(mark, "utf8")).toContain("ran");
    });

    it("leaves the empty hooks folder alone while two jobs use it at the same time", async () => {
      const mark = join(home, "hooked");
      const folder = join(home, "no-hooks");
      const second = 1_700_000_000;
      mkdirSync(join(shop, ".git", "hooks"), { recursive: true });
      writeFileSync(join(shop, ".git", "hooks", "post-checkout"), `#!/bin/sh\necho ran >> "${mark.replaceAll("\\", "/")}"\n`, { mode: 0o755 });
      mkdirSync(folder);
      utimesSync(folder, second, second);
      const made = statSync(folder);
      fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "new");');
      const results = await Promise.all([perform({ check }), perform({ check })]);
      expect(results.map(({ failure, report }) => (failure === null ? null : `${failure}: ${report}`))).toEqual([null, null]);
      expect(new Set(results.map(({ place }) => place)).size).toBe(2);
      expect([statSync(folder).ino, statSync(folder).mtimeMs]).toEqual([made.ino, made.mtimeMs]);
      expect(readdirSync(home).filter((name) => name.startsWith("no-hooks"))).toEqual(["no-hooks"]);
      expect(existsSync(mark)).toBe(false);
    });

    it.each([
      { platform: "win32", code: 0, failure: null },
      { platform: "linux", code: 3, failure: "agent" },
    ] as const)("ends soon after an agent with exit code $code on $platform when a detached child still holds the output, and says so", async ({ platform, code, failure }) => {
      const pid = join(home, "pid");
      fakeCodex(`
        process.exitCode = ${code};
        import { spawn } from "node:child_process";
        import { writeFileSync } from "node:fs";
        const options = { detached: true, stdio: ["ignore", "inherit", "inherit"], cwd: ${JSON.stringify(tmpdir())} };
        const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], options);
        writeFileSync(${JSON.stringify(pid)}, String(child.pid));
        child.unref();
        console.log("finished early");
      `);
      const begin = Date.now();
      const result = await perform({}, {}, 40_000, platform);
      const took = Date.now() - begin;
      process.kill(Number(readFileSync(pid, "utf8")));
      expect(result).toMatchObject({ failure, stopReason: null, report: expect.stringMatching(/^Whipster could not stop everything it started: .+\n\nfinished early$/u) });
      expect(took).toBeLessThan(20_000);
    });

    it("says that the project files could not be compared", async () => {
      writeFileSync(join(shop, ".gitignore"), "var/\n");
      commit("ignore");
      fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("cart.txt", "new");writeFileSync(".git/index", "broken");console.log("done");');
      const { failure, report } = await perform({ output: "var" });
      expect(failure).toBeNull();
      expect(report).toContain("Could not compare the project files before and after the run");
      expect(report).not.toContain("Project files changed");
    });

    it("notices changes outside the subfolder in which a command ran", async () => {
      const cwd = join(shop, "app");
      mkdirSync(cwd);
      writeFileSync(join(cwd, "menu.txt"), "menu");
      writeFileSync(join(shop, ".gitignore"), "var/\n");
      commit("app");
      fakeCodex('import { writeFileSync } from "node:fs";writeFileSync("../cart.txt", "new");writeFileSync("menu.txt", "new");');
      expect((await perform({ cwd, output: "var" })).report).toMatch(/Project files changed .+:\napp\/menu\.txt\ncart\.txt$/su);
    });

    describe("with links in the worktree", () => {
      const { outside, linksAtRemoval, linking } = setUpLinks();

      it("leaves them to Git outside Windows, without a walk", async () => {
        await onGitCall("remove", (program, args) => {
          const link = join(args.at(-1) ?? "", "node_modules", "deep", "linked");
          linksAtRemoval.push(lstatSync(link).isSymbolicLink());
          unlinkSync(link);
          return [program, args];
        });
        fakeCodex(linking(""));
        expect(await perform({ check }, {}, 50_000, "linux")).toMatchObject({ failure: null, place: "" });
        expect(linksAtRemoval).toEqual([true]);
        expect(opendir).not.toHaveBeenCalled();
        expect(unlink).not.toHaveBeenCalled();
      });

      it("records all of them, shared ones too, before it takes out the first, a few at once", async () => {
        writeFileSync(join(shop, ".gitignore"), "node_modules/\nvar/\n");
        commit("share");
        mkdirSync(join(shop, "var"));
        const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
        const { seen, watched } = mostAtOnce(fs.unlink);
        vi.mocked(unlink).mockImplementation(watched);
        fakeCodex(linking(`
          for (let at = 0; at < 40; at += 1) symlinkSync(${JSON.stringify(outside())}, "node_modules/deep/more" + at, "${LINK_TYPE}");
        `));
        expect(await performOnWindows({ check, share: ["var"] })).toMatchObject({ failure: null, place: "" });
        expect(readlink).toHaveBeenCalledTimes(42);
        expect(unlink).toHaveBeenCalledTimes(42);
        expect(Math.max(...vi.mocked(readlink).mock.invocationCallOrder)).toBeLessThan(Math.min(...vi.mocked(unlink).mock.invocationCallOrder));
        expect(String(vi.mocked(unlink).mock.calls[0]?.[0])).toMatch(/var$/u);
        expect(seen.most).toBe(16);
        expect(readdirSync(outside())).toEqual(["photo.txt"]);
      });

      it.each([true, false])("stops and keeps the worktree when one cannot be taken out, and the others can be put back: %s", async (canRestore) => {
        const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
        vi.mocked(unlink).mockImplementationOnce(fs.unlink).mockRejectedValueOnce(new Error("EBUSY"));
        if (!canRestore) {
          vi.mocked(symlink).mockRejectedValue(new Error("EPERM"));
        }
        fakeCodex(linking(`symlinkSync(${JSON.stringify(outside())}, "node_modules/deep/other", "${LINK_TYPE}");`));
        const { failure, report, place } = await performOnWindows({ check });
        const left = readdirSync(join(place, "node_modules", "deep"));
        expect(failure).toBeNull();
        expect(linksAtRemoval).toEqual([]);
        expect(left).toHaveLength(canRestore ? 2 : 1);
        const lost = ["linked", "other"].find((name) => !left.includes(name));
        const note = ` Links that could not be put back in the worktree: node_modules/deep/${lost}. The worktree stays in ${place}`;
        expect(report.endsWith(`No files were changed.${canRestore ? "" : note}`)).toBe(true);
      });

      it.each(["none", "accept", "reject"] as const)("unlinks them on Windows before Git removes it, with verdict %s", async (verdict) => {
        fakeCodex(linking(verdict === "none" ? "" : 'writeFileSync("cart.txt", "new");'));
        const { place } = await performOnWindows({ check });
        const message = verdict === "none" ? "" : await settleChange(runs(), shop, place, verdict, undefined, "win32");
        expect(message).not.toContain("The worktree stays");
        expect(linksAtRemoval).toEqual([false]);
        expect(readdirSync(runs()).filter((name) => !name.endsWith(".patch"))).toEqual([]);
        expect(readFileSync(join(outside(), "photo.txt"), "utf8")).toBe("photo");
      });
    });

    describe("with files that Git ignores", () => {
      const rebuilt = ["node_modules/a.js", ".venv/b.py", "dist/c.js", "src/__pycache__/d.pyc", ".pytest_cache/e", "app.tsbuildinfo"];
      const writing = (files: readonly string[]) => `
        import { mkdirSync, writeFileSync } from "node:fs";
        import { dirname } from "node:path";
        for (const file of ${JSON.stringify(files)}) {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, "data");
        }
      `;

      beforeEach(() => {
        writeFileSync(join(shop, ".gitignore"), "node_modules/\n.venv/\ndist/\n__pycache__/\n.pytest_cache/\n*.tsbuildinfo\nvar/\n*.db\n");
        commit("ignore");
      });

      it.each(["none", "accept", "reject"] as const)("keeps the worktree and names them, with verdict %s", async (verdict) => {
        const results = Array.from({ length: 12 }, (_, at) => `var/deep/${String(at + 10)}.csv`);
        fakeCodex(writing([...rebuilt, ...results, "prices.db", ...(verdict === "none" ? [] : ["cart.txt"])]));
        const result = await perform({ check });
        const text = verdict === "none" ? result.report : await settle(result.place, verdict);
        const named = ["prices.db", ...results.slice(0, 9)].join(", ");
        expect(text).toContain(`Files that Git ignores are only in the worktree: ${named}, and 3 more. The worktree stays in ${result.place}`);
        expect(readFileSync(join(result.place, "prices.db"), "utf8")).toBe("data");
        expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe(verdict === "accept" ? "data" : "old");
      });

      it.each(["none", "accept", "reject"] as const)("removes the worktree when all of them can be made again, with verdict %s", async (verdict) => {
        fakeCodex(writing([...rebuilt, ...(verdict === "none" ? [] : ["cart.txt"])]));
        const { report, place } = await perform({ check });
        const text = verdict === "none" ? report : await settle(place, verdict);
        expect(text).not.toContain("worktree stays");
        expect(readdirSync(runs()).filter((name) => !name.endsWith(".patch"))).toEqual([]);
      });

      it("keeps results in folders and files whose names only resemble build output and caches", async () => {
        const results = ["dist-data/results.csv", "http.cache", "price-cache/a.csv", "shop.egg-info/b.txt"];
        writeFileSync(join(shop, ".gitignore"), "dist-data/\n*.cache\nprice-cache/\nshop.egg-info/\n");
        commit("results");
        fakeCodex(writing(results));
        const { report, place } = await perform({ check });
        expect(report).toContain(`only in the worktree: ${results.join(", ")}. The worktree stays in ${place}`);
      });

      it("reads a few folders at once and counts the files it does not name", async () => {
        const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
        const { seen, watched } = mostAtOnce(fs.opendir);
        vi.mocked(opendir).mockImplementation(watched);
        const results = Array.from({ length: 40 }, (_, at) => `var/${String(at + 10)}/a.csv`);
        fakeCodex(writing(results));
        expect((await perform({ check })).report).toContain(`${results.slice(0, 10).join(", ")}, and 30 more.`);
        expect(seen.most).toBe(16);
      });

      it("names them also when the agent could not start", async () => {
        mkdirSync(join(shop, "var"));
        const { failure, report, place } = await new Promise<JobResult>((resolve) => {
          start({ ...JOB, cwd: shop, check, share: ["var"] }, { folder: runs(), runners: {}, timeoutMs: 50_000 }, resolve, (next) => {
            if (next !== "") {
              writeFileSync(join(next, "prices.db"), "data");
              writeFileSync(join(next, "var"), "in the way");
            }
          });
        });
        expect(failure).toBe("setup");
        expect(report).toContain(`only in the worktree: prices.db. The worktree stays in ${place}`);
        expect(readFileSync(join(place, "prices.db"), "utf8")).toBe("data");
      });
    });

    it("keeps its folders private, also one that was there before", async () => {
      mkdirSync(runs());
      chmodSync(runs(), 0o755);
      const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
      fakeCodex('import { statSync } from "node:fs";console.log((statSync(process.env.TMPDIR).mode & 0o777).toString(8));');
      const wanted = PRIVATE_MODE.toString(8);
      expect((await perform({}, {}, 50_000, "linux")).report).toBe(wanted);
      for (const folder of [runs(), join(home, "no-hooks"), expect.stringMatching(/-temp$/u)]) {
        expect(chmodSync).toHaveBeenCalledWith(folder, 0o700);
      }
      expect([mode(runs()), mode(join(home, "no-hooks"))]).toEqual([wanted, wanted]);
      chmodSync(runs(), 0o755);
      vi.mocked(chmodSync).mockClear();
      await expect(settleChange(runs(), shop, shop, "reject", undefined, "linux")).rejects.toThrow("not a separate worktree");
      expect(chmodSync).toHaveBeenCalledWith(runs(), 0o700);
      expect(mode(runs())).toBe(wanted);
    });
  });
});

describe("the token of a run", () => {
  const TOKEN = "a1".repeat(32);
  const seen = "process.env.WHIPSTER_RUN, process.env.WHIPSTER_DELEGATE, process.env.WHIPSTER_RUN_TOKEN";
  const show = `node -e "console.log(${seen}); process.exit(1)"`;

  beforeEach(() => {
    vi.stubEnv("WHIPSTER_DELEGATE", "1");
    vi.stubEnv("WHIPSTER_RUN_TOKEN", "parent-token");
  });

  it("reaches the agent and not its check, and is left out of the report", GIT_TIMEOUT, async () => {
    fakeCodex(`
      import { writeFileSync } from "node:fs";
      writeFileSync("cart.txt", [${seen}].join(" "));
      console.log("saw", ${seen});
    `);
    const result = await perform({ token: TOKEN, check: show });
    expect(result.failure).toBe("check");
    expect(result.report).toContain("saw 1 1 ***");
    expect(result.checkFailure?.output).toContain("1 undefined undefined");
    expect(JSON.stringify([result.report, result.checkFailure])).not.toContain(TOKEN);
    expect(readFileSync(join(result.place, "cart.txt"), "utf8")).toBe(`1 1 ${TOKEN}`);
  });

  it("is not taken over from the environment of Whipster", async () => {
    fakeCodex(`console.log("saw", ${seen});`);
    expect((await perform({})).report).toBe("saw 1 undefined undefined");
  });

  it("reaches an own command", async () => {
    const script = join(home, "own.mjs");
    writeFileSync(script, `console.log("saw", ${seen});`);
    const words = [process.execPath, script];
    const runners = { codex: { read: words, run: [], edit: words, report: [] } };
    expect((await perform({ token: TOKEN }, runners)).report).toBe("saw 1 1 ***");
  });
});

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobResult } from "../src/core/runners.ts";
import { clearCommitCopies, findCommit } from "./jobs.ts";
import { commit, fakeCodex, git, GIT_TIMEOUT, home, JOB, LINK_TYPE, perform, setUpJobs, shop, start } from "./test-jobs.ts";

setUpJobs();

describe("a reading task at a commit", GIT_TIMEOUT, () => {
  let first: string;
  const head = () => git("rev-parse", "HEAD").trim();
  const runs = () => join(home, "runs");
  const worktrees = () => git("worktree", "list", "--porcelain").match(/^worktree /gmu)?.length;
  const expectClean = () => {
    expect(readdirSync(runs())).toEqual([]);
    expect(worktrees()).toBe(1);
  };
  const change = (text: string) => {
    writeFileSync(join(shop, "cart.txt"), text);
    commit(text);
  };
  const waiting = (ready: string, gate: string) => `
    import { existsSync, readFileSync, writeFileSync } from "node:fs";
    writeFileSync(${JSON.stringify(ready)}, process.cwd());
    const wait = setInterval(() => {
      if (!existsSync(${JSON.stringify(gate)})) return;
      clearInterval(wait);
      console.log("cart:", readFileSync("cart.txt", "utf8"));
    }, 20);
  `;

  beforeEach(() => {
    first = head();
  });

  it("reads the old content while HEAD and the live files move on", async () => {
    const [ready, gate] = [join(home, "ready"), join(home, "gate")];
    fakeCodex(waiting(ready, gate));
    const result = perform({ commit: first.slice(0, 8) });
    await vi.waitFor(() => expect(readFileSync(ready, "utf8")).not.toBe(""), 30_000);
    change("new");
    writeFileSync(join(shop, "cart.txt"), "newer");
    writeFileSync(gate, "");
    expect(await result).toEqual({ failure: null, stopReason: null, tokens: null, place: "", report: `This task read commit ${first}.\n\ncart: old` });
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("newer");
    expectClean();
  });

  it("names the full SHA in the brief and starts from an older commit in the same subfolder", async () => {
    mkdirSync(join(shop, "app"));
    writeFileSync(join(shop, "app", "menu.txt"), "soup");
    commit("menu");
    const second = head();
    writeFileSync(join(shop, "app", "menu.txt"), "cake");
    commit("cake");
    fakeCodex('import { readFileSync } from "node:fs";console.log(readFileSync("menu.txt", "utf8"), readFileSync(0, "utf8"));');
    const { report } = await perform({ commit: second.slice(0, 10), cwd: join(shop, "app") });
    expect(report).toContain("soup Fix the cart");
    expect(report).toContain(`temporary worktree of the project at commit ${second}`);
    await expect(findCommit(join(shop, "app"), first)).rejects.toThrow(`does not exist in commit ${first}`);
    expectClean();
  });

  it("gives an own command the worktree as its folder", async () => {
    change("new");
    const tool = join(home, "own.mjs");
    writeFileSync(tool, 'import { readFileSync } from "node:fs";import { join } from "node:path";console.log(readFileSync(join(process.argv[2], "cart.txt"), "utf8"));');
    const command = [process.execPath, tool, "{folder}"];
    const { report } = await perform({ commit: first }, { codex: { read: command, run: [], edit: command, report: [] } });
    expect(report).toBe(`This task read commit ${first}.\n\nold`);
    expectClean();
  });

  it.each(["linux", "win32"] as const)("throws away what the agent changed, says so and follows no link with the rules of %s", async (platform) => {
    writeFileSync(join(shop, ".gitignore"), "*.csv\nnode_modules/\n");
    commit("ignore");
    const outside = join(home, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "photo.txt"), "photo");
    fakeCodex(`
      import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
      writeFileSync("cart.txt", "touched");
      writeFileSync("notes.txt", "");
      writeFileSync("results.csv", "");
      mkdirSync("node_modules");
      symlinkSync(${JSON.stringify(outside)}, "node_modules/linked", "${LINK_TYPE}");
      console.log("done");
    `);
    const { failure, report, place } = await perform({ commit: head() }, {}, 50_000, platform);
    expect([failure, place]).toEqual([null, ""]);
    expect(report).toMatch(/done\n\nThe agent changed files .+ thrown away:\ncart\.txt\nnotes\.txt\nresults\.csv$/su);
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
    expect(readFileSync(join(outside, "photo.txt"), "utf8")).toBe("photo");
    expectClean();
  });

  it("removes the worktree when the agent fails, breaks it or locks it", async () => {
    fakeCodex('console.error("broken");process.exit(3);');
    expect(await perform({ commit: first })).toMatchObject({ failure: "agent", place: "", report: `This task read commit ${first}.\n\nbroken` });
    expectClean();
    fakeCodex('import { rmSync } from "node:fs";rmSync(".git");console.log("done");');
    expect((await perform({ commit: first })).report).toContain("Could not check whether the agent changed files");
    expectClean();
    fakeCodex('import { execFileSync } from "node:child_process";execFileSync("git", ["worktree", "lock", "."]);console.log("done");');
    expect(await perform({ commit: first })).toMatchObject({ failure: null });
    expectClean();
  });

  it("removes the worktree after a cancel and after the time limit", async () => {
    const [ready, gate] = [join(home, "ready"), join(home, "gate")];
    fakeCodex(waiting(ready, gate));
    const finished = Promise.withResolvers<JobResult>();
    const places: string[] = [];
    const stop = start({ ...JOB, cwd: shop, commit: first }, { folder: runs(), runners: {}, timeoutMs: 50_000 }, finished.resolve, (place) => places.push(place));
    await vi.waitFor(() => expect(readFileSync(ready, "utf8")).not.toBe(""), 30_000);
    expect(places).toEqual([expect.stringMatching(/whipster-[0-9a-f]{8}-commit$/u)]);
    expect(existsSync(places[0] ?? "")).toBe(true);
    stop();
    expect(await finished.promise).toMatchObject({ failure: "agent", place: "" });
    expectClean();
    expect(await perform({ commit: first }, {}, 3000)).toMatchObject({ failure: "timeout", place: "" });
    expectClean();
  });

  it("never starts the agent for a commit that is unknown or not a commit", async () => {
    const mark = join(home, "started");
    fakeCodex(`import { writeFileSync } from "node:fs";writeFileSync(${JSON.stringify(mark)}, "");`);
    const tree = git("rev-parse", "HEAD^{tree}").trim();
    const wrong = ["0".repeat(40), "1".repeat(8), tree, "HEAD", "--all", "-f", `${first}^`, `${first}\n--all`];
    const results = await Promise.all(wrong.map((sha) => perform({ commit: sha })));
    results.forEach((result) => expect(result).toMatchObject({ failure: "setup", report: expect.stringContaining("there is no commit") }));
    expect(existsSync(mark)).toBe(false);
    expectClean();
    await expect(findCommit(home, first)).rejects.toThrow("not a git repository");
  });

  it("takes a short SHA in any case and never a branch that looks like one", async () => {
    change("new");
    git("branch", first.slice(0, 8), "HEAD");
    git("branch", "abcdef12", "HEAD");
    expect(await findCommit(shop, first.slice(0, 8).toUpperCase())).toBe(first);
    expect(await findCommit(shop, first)).toBe(first);
    await expect(findCommit(shop, "abcdef12")).rejects.toThrow("there is no commit abcdef12");
  });

  it("asks for more characters when a short SHA fits several commits", async () => {
    const commits = Array.from({ length: 1500 }, (_item, at) => `commit refs/heads/many\ncommitter t <t@example.com> ${1_700_000_000 + at} +0000\ndata 1\nx\n`);
    execFileSync("git", ["-C", shop, "fast-import", "--quiet"], { input: commits.join("\n") });
    const seen = new Set<string>();
    const shared = git("rev-list", "many").split("\n").map((sha) => sha.slice(0, 4)).find((start) => seen.has(start) || !seen.add(start));
    await expect(findCommit(shop, shared ?? "")).rejects.toThrow("give more characters");
  });

  it("clears what a closed Whipster left and nothing else", async () => {
    await clearCommitCopies(runs());
    const [left, change, broken] = ["whipster-0a1b2c3d-commit", "whipster-0a1b2c3d", "whipster-4e5f6a7b-commit"].map((name) => join(runs(), name)) as [string, string, string];
    git("worktree", "add", "-q", "--detach", left, first);
    git("worktree", "lock", left);
    writeFileSync(join(left, "cart.txt"), "touched");
    git("worktree", "add", "-q", "--detach", change, first);
    mkdirSync(broken);
    writeFileSync(join(broken, "cart.txt"), "old");
    await clearCommitCopies(runs());
    expect(readdirSync(runs())).toEqual(["whipster-0a1b2c3d"]);
    expect(worktrees()).toBe(2);
  });
});

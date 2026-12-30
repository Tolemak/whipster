import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobResult } from "../src/core/runners.ts";
import { clearCommitCopies, findCommit, keepPrograms } from "./jobs.ts";
import { ProgramFile } from "./programs.ts";
import { commit, fakeCodex, git, GIT_TIMEOUT, home, JOB, LINK_TYPE, perform, setUpJobs, shop, start } from "./test-jobs.ts";
import { gitIn } from "./test-home.ts";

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

  it("keeps the worktree while a program that the review started may still run there", async () => {
    const [gate, pid] = [join(home, "gate"), join(home, "pid")];
    const child = `const { existsSync } = require("node:fs"); setInterval(() => existsSync(${JSON.stringify(gate)}) && process.exit(), 50); setTimeout(() => process.exit(), 60000);`;
    fakeCodex(`
      import { spawn } from "node:child_process";
      import { writeFileSync } from "node:fs";
      const left = spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { detached: true, stdio: ["ignore", "inherit", "inherit"] });
      left.unref();
      writeFileSync(${JSON.stringify(pid)}, String(left.pid));
      console.log("done");
    `);
    try {
      const { report } = await perform({ commit: first });
      expect(report).toContain(`The worktree stays in ${runs()}`);
      expect(worktrees()).toBe(2);
      await clearCommitCopies(runs());
      expect(readdirSync(runs()).filter((name) => name.includes("-commit"))).toHaveLength(2);
    } finally {
      writeFileSync(gate, "");
    }
    await vi.waitFor(async () => {
      await clearCommitCopies(runs());
      expectClean();
    }, { timeout: 20_000, interval: 200 });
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

  describe("after Whipster was closed in the middle", () => {
    let copy: string;
    let mark: string;
    const add = () => git("worktree", "add", "-q", "--detach", copy, first);
    const fill = () => {
      mkdirSync(copy);
      writeFileSync(join(copy, "cart.txt"), "mine");
    };

    beforeEach(async () => {
      const seen = join(home, "seen.json");
      fakeCodex(`
        import { copyFileSync } from "node:fs";
        copyFileSync(process.cwd() + ".json", ${JSON.stringify(seen)});
        console.log(process.cwd());
      `);
      const { report } = await perform({ commit: first });
      copy = join(runs(), /whipster-[0-9a-f]{8}-commit/u.exec(report)?.[0] ?? "");
      mark = `${copy}.json`;
      expectClean();
      copyFileSync(seen, mark);
    });

    it.each([
      ["a whole copy", add],
      ["a locked and changed copy", () => {
        add();
        git("worktree", "lock", copy);
        writeFileSync(join(copy, "cart.txt"), "touched");
      }],
      ["a copy without its .git file", () => {
        add();
        rmSync(join(copy, ".git"));
      }],
      ["a copy with an empty .git file", () => {
        add();
        writeFileSync(join(copy, ".git"), "");
      }],
      ["a copy whose folder is gone", () => {
        add();
        rmSync(copy, { recursive: true });
      }],
      ["an empty folder", () => mkdirSync(copy)],
      ["only the marker", () => {}],
    ])("clears %s", async (_name, leave) => {
      leave();
      await clearCommitCopies(runs());
      expect(readdirSync(runs())).toEqual([]);
      expect(worktrees()).toBe(1);
    });

    it("keeps a copy while a program of the closed Whipster runs there and clears it once that has ended", async () => {
      add();
      const agent = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { cwd: home, detached: true, stdio: "ignore" });
      const ended = once(agent, "exit");
      try {
        const programs = join(home, "programs.json");
        new ProgramFile(programs).add(agent.pid ?? 0, copy);
        keepPrograms(new ProgramFile(programs));
        await clearCommitCopies(runs());
        expect(readFileSync(join(copy, "cart.txt"), "utf8")).toBe("old");
        expect(existsSync(mark)).toBe(true);
      } finally {
        agent.kill("SIGKILL");
      }
      await ended;
      await clearCommitCopies(runs());
      expect(readdirSync(runs())).toEqual([]);
      expect(worktrees()).toBe(1);
    });

    it("leaves a worktree and a folder that it did not mark", async () => {
      rmSync(mark);
      add();
      const other = join(runs(), "whipster-4e5f6a7b-commit");
      mkdirSync(other);
      writeFileSync(join(other, "cart.txt"), "mine");
      await clearCommitCopies(runs());
      expect(readFileSync(join(copy, "cart.txt"), "utf8")).toBe("old");
      expect(readFileSync(join(other, "cart.txt"), "utf8")).toBe("mine");
      expect(worktrees()).toBe(2);
    });

    it.each([
      ["a folder that is no worktree", fill],
      ["a repository of its own", () => {
        fill();
        gitIn(copy, ["init", "-q", "--template="]);
      }],
      ["a worktree of another repository", () => {
        const other = join(home, "other");
        cpSync(shop, other, { recursive: true });
        gitIn(other, ["worktree", "add", "-q", "--detach", copy, first]);
        writeFileSync(join(copy, "cart.txt"), "mine");
      }],
      ["a folder with a marker for another one", () => {
        add();
        writeFileSync(join(copy, "cart.txt"), "mine");
        writeFileSync(mark, JSON.stringify({ ...JSON.parse(readFileSync(mark, "utf8")), copy: "whipster-4e5f6a7b-commit" }));
      }],
      ["a worktree behind a link", () => {
        const outside = join(home, "outside");
        git("worktree", "add", "-q", "--detach", outside, first);
        writeFileSync(join(outside, "cart.txt"), "mine");
        symlinkSync(outside, copy, LINK_TYPE);
      }],
    ])("leaves %s even next to a marker", async (_name, leave) => {
      leave();
      await clearCommitCopies(runs());
      expect(readFileSync(join(copy, "cart.txt"), "utf8")).toBe("mine");
    });
  });

  it.each(["blob:none", "tree:0"])("refuses a commit with objects missing from a partial clone (%s) and downloads nothing", async (filter) => {
    change("new");
    git("config", "uploadpack.allowFilter", "true");
    git("config", "uploadpack.allowAnySHA1InWant", "true");
    const partial = join(home, "partial");
    gitIn(home, ["clone", "-q", "--no-local", `--filter=${filter}`, pathToFileURL(shop).href, partial]);
    const missing = () => gitIn(partial, ["rev-list", "--objects", "--no-walk", "--missing=print", first]).match(/^\?/gmu)?.length;
    const before = missing();
    expect(before).toBeGreaterThan(0);
    const mark = join(home, "started");
    fakeCodex(`import { writeFileSync } from "node:fs";writeFileSync(${JSON.stringify(mark)}, "");`);
    expect(await perform({ commit: first, cwd: partial })).toMatchObject({ failure: "setup", report: expect.stringContaining(`objects of commit ${first} are missing`) });
    expect([missing(), existsSync(mark), readdirSync(runs())]).toEqual([before, false, []]);
  });

  it("leaves Git LFS files as pointers and names them in the brief and in the report", async () => {
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize 5\n`;
    writeFileSync(join(shop, ".gitattributes"), "*.bin filter=lfs -text\n");
    writeFileSync(join(shop, "photo.bin"), pointer);
    writeFileSync(join(shop, "about-lfs.txt"), `A pointer starts with:\n${pointer}`);
    commit("photo");
    const smudge = join(home, "smudge.mjs");
    const marked = join(home, "marked");
    writeFileSync(smudge, `
      import { existsSync, writeFileSync } from "node:fs";
      writeFileSync(${JSON.stringify(marked)}, String(existsSync(process.cwd() + ".json")));
      process.stdin.on("data", (part) => process.stdout.write(process.env.GIT_LFS_SKIP_SMUDGE === "1" ? part : "downloaded"));
    `);
    git("config", "filter.lfs.smudge", [process.execPath, smudge].map((path) => `"${path.replaceAll("\\", "/")}"`).join(" "));
    fakeCodex('import { readFileSync } from "node:fs";console.log(readFileSync("photo.bin", "utf8"), readFileSync(0, "utf8"));');
    const { failure, report } = await perform({ commit: head() });
    const note = "Git LFS files are only pointers in the worktree, so their content cannot be read there: photo.bin.";
    expect(failure).toBeNull();
    expect(readFileSync(marked, "utf8")).toBe("true");
    expect(report).toContain(pointer.trim());
    expect(report.split(note)).toHaveLength(3);
    expect(report).not.toContain("thrown away:");
    expectClean();
  });

  it("names submodules as not present in the brief and in the report", async () => {
    mkdirSync(join(shop, "libs", "pay"), { recursive: true });
    git("update-index", "--add", "--cacheinfo", `160000,${first},libs/pay`);
    commit("submodule");
    fakeCodex('import { readFileSync } from "node:fs";console.log(readFileSync(0, "utf8"));');
    const { failure, report } = await perform({ commit: head() });
    expect(failure).toBeNull();
    expect(report.split("Submodules are not present in the worktree, so their files cannot be read there: libs/pay.")).toHaveLength(3);
    expect((await perform({ commit: first })).report).not.toContain("Submodules");
    expectClean();
  });
});

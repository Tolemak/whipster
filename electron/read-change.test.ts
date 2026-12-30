import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetChange, readChange, settleChange } from "./jobs.ts";
import { removeNow } from "./test-home.ts";
import { commit, fakeCodex, git, GIT_TIMEOUT, home, perform, setUpJobs, shop } from "./test-jobs.ts";

vi.mock("node:child_process", async (importOriginal) => {
  const processes = await importOriginal<typeof import("node:child_process")>();
  return { ...processes, spawn: vi.fn<typeof processes.spawn>(processes.spawn) };
});

describe("reading a change", GIT_TIMEOUT, () => {
  setUpJobs();
  let place: string;
  const runs = () => join(home, "runs");
  const read = (file = "") => readChange(runs(), shop, place, file);
  const write = (name: string, content: string | Buffer) => writeFileSync(join(place, name), content);

  const diffs = () =>
    vi.mocked(spawn).mock.calls.map(([, args]) => args as readonly string[]).filter((args) => args.includes("diff"));

  beforeEach(() => {
    writeFileSync(join(shop, "icon.bin"), Buffer.from([0, 1, 2, 0, 255]));
    writeFileSync(join(shop, "gone.txt"), "gone\n");
    writeFileSync(join(shop, "before.txt"), "one\ntwo\nthree\nfour\n");
    commit("more");
    place = join(runs(), "copy");
    git("worktree", "add", "-q", "--detach", place, "HEAD");
  });

  it("shows commits of the agent and new, deleted, renamed and binary files, and leaves the worktree as it was", async () => {
    write("cart.txt", "new\n");
    git("-C", place, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-a", "-m", "work");
    write("menu.txt", "menu\n");
    write("photo.bin", Buffer.from([0, 1, 2, 0, 255]));
    write("package-lock.json", "{}\n");
    removeNow(join(place, "gone.txt"));
    renameSync(join(place, "before.txt"), join(place, "after.txt"));
    const before = git("-C", place, "status", "--porcelain");

    const { text } = await read();
    expect(text?.split("\n\n")[0]?.split("\n").slice(1).toSorted()).toEqual([
      "A menu.txt | +1 -0",
      "A package-lock.json | +1 -0 (generated or lock file, not shown)",
      "A photo.bin | binary",
      "D gone.txt | +0 -1",
      "M cart.txt | +1 -1",
      "R before.txt => after.txt | +0 -0",
    ]);
    expect(text).toContain("+menu");
    expect(text).toContain("-gone");
    expect(text).toContain("rename to after.txt");
    expect(text).toContain("The binary content is not shown.");
    expect(text).not.toContain("+{}");
    expect((await read("package-lock.json")).text).toContain("+{}");
    expect(git("-C", place, "status", "--porcelain")).toBe(before);
    expect(readdirSync(runs())).toEqual(["copy"]);
  });

  it("reads no file outside the change, not even one that exists", async () => {
    write("cart.txt", "new\n");
    writeFileSync(join(home, "private.txt"), "private");
    const names = ["../../private.txt", join(home, "private.txt"), "before.txt", ".git", "--output=x"];
    const found = await Promise.all(names.map((name) => read(name)));
    expect(found.map(({ text }) => text)).toEqual(names.map(() => null));
  });

  it("gives a seal that refuses the change after a later edit and takes the one that was read", async () => {
    write("cart.txt", "new\n");
    const { seal } = await read();
    mkdirSync(join(place, "out"));
    write("out/late.txt", "written by tests\n");
    await expect(settleChange(runs(), shop, place, "accept", seal)).rejects.toThrow("Read the change again with read_change");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
    removeNow(join(place, "out"));
    expect((await read()).seal).toBe(seal);
    expect(await settleChange(runs(), shop, place, "accept", seal)).toContain("not committed");
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("new\n");
    expect(existsSync(join(shop, "out"))).toBe(false);
  });

  it("binds the seal to the base, for a reader and a judge, and takes no seal of the tree alone", async () => {
    write("cart.txt", "new\n");
    fakeCodex('console.log("VERDICT: accept");');
    const { seal } = await read();
    expect((await perform({ place, judges: true })).seal).toBe(seal);
    git("-C", place, "add", "-A");
    const tree = git("-C", place, "write-tree").trim();
    await expect(settleChange(runs(), shop, place, "accept", tree)).rejects.toThrow("Read the change again");

    git("-C", place, "reset", "-q", "--soft", "HEAD~1");
    git("-C", place, "reflog", "expire", "--expire=all", "HEAD");
    expect(git("-C", place, "write-tree").trim()).toBe(tree);
    await expect(settleChange(runs(), shop, place, "accept", seal)).rejects.toThrow("Read the change again");
    expect((await read()).seal).not.toBe(seal);
    expect(readFileSync(join(shop, "cart.txt"), "utf8")).toBe("old");
  });

  it("shows the target of a link that replaced a binary file", async () => {
    git("config", "core.symlinks", "false");
    write("icon.bin", "../outside/target");
    const target = git("-C", place, "hash-object", "-w", "icon.bin").trim();
    git("-C", place, "update-index", "--cacheinfo", `120000,${target},icon.bin`);
    const { text } = await read();
    expect(text).toContain("T icon.bin | binary\n");
    expect(text).toContain("The binary content is not shown.");
    expect(text).toContain("+../outside/target");
  });

  it("prepares the text once for all pages without binary data, looks for edits on each and lets the text go", async () => {
    write("cart.txt", "new\n");
    write("icon.bin", Buffer.from([0, 3]));
    const first = await read();
    expect(diffs()).toHaveLength(2);
    expect(diffs().flat()).not.toContain("--binary");
    vi.mocked(spawn).mockClear();
    expect(await read()).toEqual(first);
    expect(diffs()).toEqual([]);

    write("cart.txt", "newer\n");
    const edited = await read();
    expect(edited.seal).not.toBe(first.seal);
    expect(edited.text).toContain("+newer");

    vi.mocked(spawn).mockClear();
    forgetChange(join(runs(), "other"));
    await read();
    expect(diffs()).toEqual([]);
    forgetChange(place);
    await read();
    expect(diffs()).toHaveLength(2);

    await settleChange(runs(), shop, place, "accept", edited.seal);
    expect(readFileSync(join(shop, "icon.bin"))).toEqual(Buffer.from([0, 3]));
  });

  it("keeps the text only for a short time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      write("cart.txt", "new\n");
      await read();
      vi.mocked(spawn).mockClear();
      vi.advanceTimersByTime(4 * 60_000);
      await read();
      vi.advanceTimersByTime(4 * 60_000);
      await read();
      expect(diffs()).toEqual([]);
      vi.advanceTimersByTime(6 * 60_000);
      await read();
      expect(diffs()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a folder that is not a worktree of the project", async () => {
    await expect(readChange(runs(), shop, shop, "")).rejects.toThrow("not a separate worktree");
  });
});

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readChange, settleChange } from "./jobs.ts";
import { removeNow } from "./test-home.ts";
import { commit, git, GIT_TIMEOUT, home, setUpJobs, shop } from "./test-jobs.ts";

describe("reading a change", GIT_TIMEOUT, () => {
  setUpJobs();
  let place: string;
  const runs = () => join(home, "runs");
  const read = (file = "") => readChange(runs(), shop, place, file);
  const write = (name: string, content: string | Buffer) => writeFileSync(join(place, name), content);

  beforeEach(() => {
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

  it("refuses a folder that is not a worktree of the project", async () => {
    await expect(readChange(runs(), shop, shop, "")).rejects.toThrow("not a separate worktree");
  });
});

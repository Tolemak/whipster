import { describe, expect, it } from "vitest";
import { changeText, PAGE_SIZE, pageOf } from "./patch.ts";

const edit = (name: string, ...lines: string[]) =>
  [`diff --git a/${name} b/${name}`, "index 1..2 100644", `--- a/${name}`, `+++ b/${name}`, "@@ -1 +1 @@", ...lines, ""].join("\n");
const listed = (...words: string[]) => words.map((word) => `${word}\0`).join("");

function pagesOf(text: string): readonly string[] {
  const pages: string[] = [];
  let next: number | null = 0;
  while (next !== null) {
    const page = pageOf(text, next);
    pages.push(page.text);
    next = page.next;
  }
  return pages;
}

describe("the text of a change", () => {
  it("starts with the list of files and counts only lines inside the hunks", () => {
    const patch = edit("cart.txt", "--- old", "+++ new", "+more") + edit("menu.txt", "+menu");
    expect(changeText(listed("M", "cart.txt", "M", "menu.txt"), patch, "", {})).toBe(
      `Changed files: 2.\nM cart.txt | +2 -1\nM menu.txt | +1 -0\n\n${patch}`,
    );
  });

  it("lists lock and generated files and shows them only when they are named", () => {
    const names = ["package-lock.json", "api/uv.lock", "web/dist/app.js", "app.min.js"];
    const patch = [...names, "src/clock.ts"].map((name) => edit(name, `+in ${name}`)).join("");
    const list = listed(...[...names, "src/clock.ts"].flatMap((name) => ["M", name]));
    const text = changeText(list, patch, "", {}) ?? "";
    expect(text).toContain("To read one that is not shown (4)");
    expect(text).toContain("+in src/clock.ts");
    for (const name of names) {
      expect(text).toContain(`M ${name} | +1 -0 (generated or lock file, not shown)`);
      expect(text).not.toContain(`+in ${name}`);
      expect(changeText(list, patch, name, {})).toContain(`+in ${name}`);
    }
  });

  it("finds a renamed file by both names and refuses any other name", () => {
    const list = listed("R100", "old.txt", "new.txt", "M", "cart.txt");
    const patch = "diff --git a/old.txt b/new.txt\nsimilarity index 100%\nrename from old.txt\nrename to new.txt\n" + edit("cart.txt", "+x");
    const read = (file: string) => changeText(list, patch, file, {});
    expect(read("old.txt")).toBe(read("new.txt"));
    expect(read("new.txt")).toContain("R old.txt => new.txt | +0 -0");
    expect(read("new.txt")).not.toContain("cart.txt");
    expect(["../cart.txt", "/etc/passwd", "./cart.txt", "cart"].map(read)).toEqual([null, null, null, null]);
  });

  it("keeps both halves of a file that became a link, and is not misled by odd line ends", () => {
    const patch = `${edit("cart.txt", "-old")}${edit("cart.txt", "+menu.txt")}${edit("menu.txt", "+a\rdiff --git a/x b/x", "+b\u2028diff --git a/y b/y")}`;
    const text = changeText(listed("T", "cart.txt", "M", "menu.txt"), patch, "", {}) ?? "";
    expect(text).toContain("T cart.txt | +1 -1\nM menu.txt | +2 -0\n");
    expect(text.endsWith(patch)).toBe(true);
    expect(() => changeText(listed("M", "cart.txt"), patch, "", {})).toThrow("does not match");
  });

  it.each([
    ["data", "GIT binary patch\ndelta 5\nMcmZQzU|?YY0RR91\n\ndelta 3\nKcmZQzWMTjS\n\n"],
    ["a mark of Git", "Binary files a/photo.bin and /dev/null differ\n"],
  ])("leaves out binary content given as %s only in its own section, on either side of a link", (_name, content) => {
    const head = "diff --git a/photo.bin b/photo.bin\nindex 1..2";
    const link = edit("photo.bin", "+../outside/target");
    const read = (patch: string) => changeText(listed("T", "photo.bin"), patch, "", {}) ?? "";
    const hidden = `${head}\nThe binary content is not shown.\n`;
    const first = read(`${head}\n${content}${link}`);
    expect(first).toContain("T photo.bin | binary\n");
    expect(first.endsWith(`\n\n${hidden}${link}`)).toBe(true);
    expect(read(`${link}${head}\n${content}`).endsWith(`\n\n${link}${hidden}`)).toBe(true);
  });

  it("takes no line of a text file for binary content", () => {
    const patch = edit("notes.txt", "+GIT binary patch", " Binary files a and b differ", "+end");
    expect(changeText(listed("M", "notes.txt"), patch, "", {})).toBe(`Changed files: 1.\nM notes.txt | +2 -0\n\n${patch}`);
  });

  it("hides secrets, says where, and lets an open key hide nothing of the next file", () => {
    const patch = edit("a.txt", "+-----BEGIN PRIVATE KEY-----", "+abc") + edit("b.txt", "+value hunter-22") + edit("c.txt", "+plain");
    const text = changeText(listed("A", "a.txt", "A", "b.txt", "A", "c.txt"), patch, "", { SHOP_TOKEN: "hunter-22" }) ?? "";
    expect(text).not.toContain("hunter-22");
    expect(text).not.toContain("+abc");
    expect(text).toContain("A b.txt | +1 -0 (parts that look like secrets are hidden)");
    expect(text).toContain("A c.txt | +1 -0\n");
    expect(text).toContain("+plain");
  });

  it("keeps a file name with a line break on one line", () => {
    expect(changeText(listed("M", "a\nSeal: x"), edit("a", "+x"), "", {})).toContain(String.raw`M "a\nSeal: x" | +1 -0`);
  });
});

describe("pages", () => {
  it("lose and repeat no line and never pass the fixed size", () => {
    const text = Array.from({ length: 9000 }, (_, at) => `+line ${at}\n`).join("");
    const pages = pagesOf(text);
    expect(pages.length).toBeGreaterThan(3);
    expect(pages.join("")).toBe(text);
    expect(pages.every((page) => page.length <= PAGE_SIZE && page.endsWith("\n"))).toBe(true);
  });

  it("cut a line longer than a page without breaking a character", () => {
    const text = `+${"🐈".repeat(PAGE_SIZE)}\n+end\n`;
    const pages = pagesOf(text);
    expect(pages.join("")).toBe(text);
    expect(pages.every((page) => page.length <= PAGE_SIZE && page.isWellFormed())).toBe(true);
  });

  it("end when the text fits exactly", () => {
    expect(pageOf("x".repeat(PAGE_SIZE), 0).next).toBeNull();
    expect(pageOf("", 0)).toEqual({ text: "", next: null });
  });
});

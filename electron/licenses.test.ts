import { existsSync, readFileSync } from "node:fs";
import { build } from "vite";
import { describe, expect, it } from "vitest";

function extraResources() {
  const config = readFileSync("electron-builder.yml", "utf8").replaceAll("\r\n", "\n");
  const block = config.match(/^extraResources:\n((?: .*\n)+)/mu)?.[1] ?? "";
  return [...block.matchAll(/^ {2}- from: (\S+)\n {4}to: (\S+)$/gmu)].map(([, from, to]) => ({ from, to }));
}

describe("licences in the installers", () => {
  it("packs the licence of Whipster into the resources folder", () => {
    expect(extraResources()).toContainEqual({ from: "LICENSE", to: "LICENSE" });
    expect(existsSync("LICENSE")).toBe(true);
  });

  it("packs the generated list, which names react and react-dom", async () => {
    const result = await build({ build: { write: false }, logLevel: "silent" });
    const files = [result].flat().flatMap((bundle) => ("output" in bundle ? bundle.output : []));
    const list = files.find((file) => file.fileName === "licenses.md");
    if (list?.type !== "asset") {
      throw new Error("Missing licence list");
    }
    const names = [...String(list.source).matchAll(/^## (\S+)/gmu)].map(([, name]) => name);
    expect(names).toEqual(expect.arrayContaining(["react", "react-dom"]));
    expect(extraResources()).toContainEqual({ from: `dist/${list.fileName}`, to: "licenses.md" });
  });
});

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { describe, expect, it } from "vitest";

describe("release", () => {
  it.each(["index.html", "cat.html"])("restricts packaged %s to local scripts, styles and images before its first asset request", async (name) => {
    const result = await build({ build: { write: false }, logLevel: "silent" });
    const files = [result].flat().flatMap((bundle) => ("output" in bundle ? bundle.output : []));
    const page = files.find((file) => file.fileName === name);
    if (page?.type !== "asset") {
      throw new Error("Missing page HTML");
    }
    const html = String(page.source);
    const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/u);
    expect(policy?.index).toBeLessThan(html.search(/<(?:link|script)\b/u));
    const sources = new Map<string, string>();
    for (const directive of policy?.[1]?.replaceAll("&#39;", "'").split(";") ?? []) {
      const [key, ...values] = directive.trim().split(/\s+/u);
      if (key) {
        sources.set(key, values.join(" "));
      }
    }
    for (const resource of ["script", "style", "img"]) {
      expect(sources.get(`${resource}-src`)).toBe("'self'");
    }
    for (const resource of ["connect", "font", "media", "object", "frame"]) {
      expect(sources.get(`${resource}-src`) ?? sources.get("default-src")).toBe("'none'");
    }
    for (const directive of ["worker-src", "base-uri", "form-action"]) {
      expect(sources.get(directive)).toBe("'none'");
    }
    for (const extension of ["js", "css"]) {
      const used = files.filter((file) => file.fileName.endsWith(`.${extension}`) && html.includes(`="./${file.fileName}"`));
      expect(used).not.toHaveLength(0);
    }
  });

  it.runIf(process.platform === "linux")("prints and saves only installer hashes when a previous checksum list exists", () => {
    const workflow = readFileSync(".github/workflows/release.yml", "utf8");
    const command = workflow.match(/- run: (sha256sum .+)/u)?.[1];
    if (!command) {
      throw new Error("Missing checksum step");
    }
    const cwd = mkdtempSync(join(tmpdir(), "whipster-release-"));
    try {
      const installers = ["Whipster Setup.exe", "Whipster.dmg", "Whipster.AppImage"];
      const list = join(cwd, "SHA256SUMS.txt");
      writeFileSync(list, "old checksums");
      for (const name of installers) {
        writeFileSync(join(cwd, name), name);
      }
      const log = execFileSync("bash", ["-eo", "pipefail", "-c", command], { cwd, encoding: "utf8" });
      expect(log).toBe(readFileSync(list, "utf8"));
      expect(log.trim().split("\n").sort()).toEqual(
        installers.map((name) => `${createHash("sha256").update(name).digest("hex")}  ${name}`).sort(),
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

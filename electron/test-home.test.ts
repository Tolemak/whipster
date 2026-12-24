import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { gitIn, removeNow } from "./test-home.ts";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn<() => string>() }));
vi.mock("node:fs", () => ({ mkdtempSync: vi.fn<() => string>(), rmSync: vi.fn<() => void>() }));

const stuck = () => {
  throw Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" });
};

beforeEach(() => {
  vi.mocked(execFileSync).mockReset().mockReturnValue("done");
  vi.mocked(rmSync).mockReset();
});

describe("the helpers of the tests", () => {
  it("retries a removal that Windows refuses for a moment", () => {
    removeNow("C:/work/running");
    expect(rmSync).toHaveBeenCalledWith("C:/work/running", expect.objectContaining({ recursive: true, maxRetries: 12, retryDelay: 100 }));
  });

  it("gives Git a time limit, no prompt and another try when init gets stuck", () => {
    vi.mocked(execFileSync).mockImplementationOnce(stuck);
    expect(gitIn("repo", ["init", "-q"])).toBe("done");
    expect(execFileSync).toHaveBeenCalledTimes(2);
    expect(execFileSync).toHaveBeenLastCalledWith(
      "git",
      ["-C", "repo", "init", "-q"],
      expect.objectContaining({ timeout: 60_000, env: expect.objectContaining({ GIT_TERMINAL_PROMPT: "0" }) }),
    );
  });

  it("gives up after three stuck tries and does not repeat other commands", () => {
    vi.mocked(execFileSync).mockImplementation(stuck);
    expect(() => gitIn("repo", ["init"])).toThrow("ETIMEDOUT");
    expect(execFileSync).toHaveBeenCalledTimes(3);
    expect(() => gitIn("repo", ["commit"])).toThrow("ETIMEDOUT");
    expect(execFileSync).toHaveBeenCalledTimes(4);
  });
});

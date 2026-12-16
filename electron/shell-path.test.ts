import { describe, expect, it, vi } from "vitest";
import { loginPath } from "./shell-path.ts";
import type { Run } from "./windows.ts";

describe("loginPath", () => {
  it("takes PATH from between the marks and skips shell greetings", async () => {
    const runner = vi.fn<Run>().mockResolvedValue("welcome\n__whipster__/opt/homebrew/bin:/usr/bin__whipster__\nbye");
    expect(await loginPath("darwin", "/bin/zsh", runner)).toBe("/opt/homebrew/bin:/usr/bin");
    expect(runner.mock.calls[0]?.[0]).toBe("/bin/zsh");
  });

  it("gives nothing on Windows, without a shell or when the shell fails", async () => {
    const runner = vi.fn<Run>().mockRejectedValue(new Error("no shell"));
    expect(await loginPath("win32", "/bin/bash", runner)).toBeNull();
    expect(await loginPath("linux", undefined, runner)).toBeNull();
    expect(runner).not.toHaveBeenCalled();
    expect(await loginPath("linux", "/bin/bash", runner)).toBeNull();
    expect(await loginPath("linux", "/bin/bash", vi.fn<Run>().mockResolvedValue("nothing"))).toBeNull();
  });
});

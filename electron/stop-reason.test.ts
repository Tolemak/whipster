import { describe, expect, it } from "vitest";
import { statedReason, stderrReason } from "./stop-reason.ts";

describe("the reason an agent gives for its end", () => {
  it.each([
    "Usage limit reached",
    "Rate limit exceeded",
    "Too many requests",
    "rate_limit_error",
    "You've hit your limit",
    "Quota exceeded",
    "Error 429: rate_limit",
    "You are being rate limited.",
  ])("is a limit in %s", (text) => {
    expect(statedReason(text)).toBe("limit");
  });

  it.each(["Could not read src/rate_limit.test.ts", "Failed in rate-limit/index.ts", "Wrote docs\\rate_limit.md", "my_rate_limit_test broke", "Connection closed", ""])(
    "is not a limit in %s",
    (text) => {
      expect(statedReason(text)).toBeNull();
    },
  );
});

describe("a warning that a limit is near", () => {
  it.each(["Usage limit is near", "Approaching your usage limit", "You are close to your rate limit", "Usage limit almost reached", "You have used 90% of your usage limit"])(
    "is not a reached limit in %s",
    (text) => {
      expect(statedReason(text)).toBeNull();
    },
  );

  it("does not hide a limit reached after it", () => {
    expect(statedReason("Usage limit is near\nUsage limit reached")).toBe("limit");
    expect(statedReason("Usage limit is near. Rate limit exceeded.")).toBe("limit");
    expect(statedReason("Usage limit reached: 100% of your usage limit is used")).toBe("limit");
  });
});

describe("the reason in the last error line of a failed agent", () => {
  it.each([
    "You hit your limit\ntokens used\n26 386",
    "tool output\nERROR: You've hit your usage limit. Try again in 3 days.\ntokens used: 1,234\n",
    "2026-12-30T10:00:00.123Z ERROR codex_core: usage_limit_reached\r\n",
    "ERROR: exceeded retry limit, last status: 429 Too Many Requests",
    "\u001B[91m\u001B[1mError: \u001B[0mRate limit exceeded",
    "API Error: Rate limit reached",
    "Usage limit reached\nWarning: no last agent message",
    "429 Too Many Requests",
    "HTTP 429 Too Many Requests",
    "HTTP/1.1 429 Too Many Requests\r\n",
    "HTTP/2 429",
    "status 429",
    "status code: 429",
    "Error: HTTP 429",
  ])("is a limit in %j", (stderr) => {
    expect(stderrReason(stderr)).toBe("limit");
  });

  it.each([
    "429 too many requests\nERROR: stream disconnected",
    "ERROR: usage limit reached\nFAIL cart.test.ts",
    "FAIL shop > returns too many requests",
    "ERROR: cannot open src/rate_limit.ts",
    "tokens used\n12",
    "",
    "FAIL shop > answers HTTP 429 Too Many Requests",
    "✗ 429 Too Many Requests",
    "HTTP 429 Too Many Requests > is retried",
    "HTTP 429 too many requests.test.ts",
    "status 429.test.ts",
    "Error: cannot open src/status 429.ts",
    "HTTP 4290",
    "429 Too Many Requests\nERROR: stream disconnected",
    "ERROR: usage limit is near",
  ])("is not a limit in %j", (stderr) => {
    expect(stderrReason(stderr)).toBeNull();
  });

  it("is a missing permission only when the last line says so", () => {
    expect(stderrReason("Error: permission required for Read")).toBe("permission");
    expect(stderrReason("permission required\nERROR: stream disconnected")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { redact } from "./redact.ts";

const filler = (length: number) => "a1B2".repeat(length).slice(0, length);

describe("secrets in a report", () => {
  it.each([
    ["a GitHub token", `ghp_${filler(36)}`],
    ["a fine-grained GitHub token", `github_pat_${filler(40)}`],
    ["a GitLab token", `glpat-${filler(20)}`],
    ["an API key", `sk-proj-${filler(40)}`],
    ["an AWS key id", `AKIA${"Q7".repeat(8)}`],
    ["a Google key", `AIza${filler(35)}`],
    ["a Slack token", `xoxb-${filler(24)}`],
    ["an npm token", `npm_${filler(36)}`],
    ["a signed web token", `eyJ${filler(20)}.${filler(20)}.${filler(20)}`],
  ])("hides %s", (_name, secret) => {
    expect(redact(`failed with ${secret} here`)).toBe("failed with *** here");
  });

  it.each([
    [`Authorization: Bearer ${filler(24)}`, "Authorization: Bearer ***"],
    [`fetch https://ola:${filler(12)}@example.com/repo.git`, "fetch https://***@example.com/repo.git"],
    [`DB_PASSWORD=${filler(12)} npm test`, "DB_PASSWORD=*** npm test"],
    [`{"client_secret": "${filler(16)}"}`, '{"client_secret": "***"}'],
  ])("hides the secret part of %s", (text, hidden) => {
    expect(redact(text)).toBe(hidden);
  });

  it("hides the value of a variable whose name says it is secret", () => {
    const env = { SHOP_API_KEY: "plain words 123", MY_PAT: "another-value", STAGE: "production", SSH_AUTH_SOCK: "/run/agent.sock", SHORT_TOKEN: "abc" };
    expect(redact("plain words 123 another-value production /run/agent.sock abc", env)).toBe("*** *** production /run/agent.sock abc");
  });

  it("hides a private key, also when its end was cut off", () => {
    const begin = ["-----BEGIN", "RSA PRIVATE", "KEY-----"].join(" ");
    expect(redact(`key:\n${begin}\n${filler(64)}`)).toBe("key:\n***");
  });

  it("leaves ordinary output alone", () => {
    const text = "SyntaxError: Unexpected token: }\ntokens used: 1234\nhttps://example.com/a@b\nexpected 2 to be 3";
    expect(redact(text, {})).toBe(text);
  });
});

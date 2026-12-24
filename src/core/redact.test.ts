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

  it("hides a signed web token that follows a hyphen", () => {
    expect(redact(`id-eyJ${filler(20)}.${filler(20)}.${filler(20)} end`)).toBe("id-*** end");
  });

  it.each([
    ['password="abcdef second-half" next', 'password="***" next'],
    ["password='abcdef second-half', next", "password='***', next"],
    ['{"password": "abc, d;e & f", "user": "ola"}', '{"password": "***", "user": "ola"}'],
    ['password="abcdef \\"inner\\" second-half" next', 'password="***" next'],
    ["password=\"it's a second-half\" next", 'password="***" next'],
    ['password="abcdef second-half\nnext line', 'password="***\nnext line'],
    ["password='abcdef second-half\r\nnext line", "password='***\r\nnext line"],
    [JSON.stringify({ log: 'password="abcdef second-half" next' }), JSON.stringify({ log: 'password="***" next' })],
    [JSON.stringify({ log: '{"api_key": "abcdef second-half"}' }), JSON.stringify({ log: '{"api_key": "***"}' })],
  ])("hides the whole quoted value in %s", (text, hidden) => {
    expect(redact(text)).toBe(hidden);
    expect(redact(hidden)).toBe(hidden);
  });

  it("hides the rest of a quoted value that starts with a known secret", () => {
    expect(redact('password="abcdef second-half"', { SHOP_TOKEN: "abcdef" })).toBe('password="***"');
  });

  it("hides the value of a secret variable also where JSON escapes it", () => {
    const secret = 'plain "words" 123';
    expect(redact(JSON.stringify({ log: secret }), { SHOP_API_KEY: secret })).toBe('{"log":"***"}');
  });

  it.each([
    ["an address with colons", `https://${":".repeat(199_990)}`],
    ["addresses", "https://a:".repeat(20_000)],
    ["a long scheme", "a.".repeat(100_000)],
    ["key beginnings", "-----BEGIN ".repeat(18_000)],
    ["key names", `-----BEGIN ${"PRIVATE KEY ".repeat(16_600)}`],
    ["whole key beginnings", ["-----BEGIN PRIVATE", "KEY----------END "].join(" ").repeat(5500)],
    ["GitHub tokens", "ghp_a-".repeat(33_000)],
    ["fine-grained GitHub tokens", "github_pat_a-".repeat(15_000)],
    ["GitLab tokens", "glpat-.".repeat(28_000)],
    ["API keys", "sk-.".repeat(50_000)],
    ["AWS key ids", "AKIA-".repeat(40_000)],
    ["Google keys", "AIza.".repeat(40_000)],
    ["Slack tokens", "xoxb-.".repeat(33_000)],
    ["npm tokens", "npm_a-".repeat(33_000)],
    ["web tokens after hyphens", "eyJ-".repeat(50_000)],
    ["web tokens inside words", "aeyJ".repeat(50_000)],
    ["web tokens with one dot", `${"eyJ-".repeat(25_000)}.${"eyJ-".repeat(25_000)}`],
    ["web tokens with many dots", "eyJabcdefgh.".repeat(16_600)],
    ["authorization with spaces", `Bearer${" ".repeat(200_000)}`],
    ["authorizations", "Basic ".repeat(33_000)],
    ["a name with spaces", `token${" ".repeat(200_000)}`],
    ["a name with spaces after the sign", `token=${" ".repeat(200_000)}`],
    ["a name with backslashes", `token${"\\".repeat(200_000)}`],
    ["an open quote", `token="${"a".repeat(200_000)}`],
    ["an open quote with backslashes", `token=${"\\".repeat(66_000)}"${"\\".repeat(66_000)}a${"\\".repeat(66_000)}`],
    ["names", "token=".repeat(33_000)],
    ["quoted names", 'token="'.repeat(28_000)],
    ["empty quoted values", 'token="" '.repeat(22_000)],
  ])("takes little time on 200 kB of %s", (_name, text) => {
    const started = performance.now();
    redact(text);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("leaves ordinary output alone", () => {
    const text = "SyntaxError: Unexpected token: }\ntokens used: 1234\nhttps://example.com/a@b\nexpected 2 to be 3";
    expect(redact(text, {})).toBe(text);
  });
});

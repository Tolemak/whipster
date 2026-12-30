export const LENGTH_MS = 60_000;
export const FRAME_MS = 100;

export const CHAPTERS = ["sessions", "waiting", "consent", "handover", "accepted", "limit"];

export const SESSIONS = {
  shop: { client: "claude", entrypoint: "claude-desktop", project: "coffee-shop" },
  api: { client: "codex", entrypoint: "", project: "roastery-api" },
  site: { client: "grok", entrypoint: "", project: "menu-site" },
};

const cartTests = `import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "./cart.mjs";

test("an empty cart costs nothing", () => assert.equal(total([]), 0));
test("adds up the items", () => assert.equal(total([{ price: 3, count: 1 }, { price: 4, count: 1 }]), 7));
test("counts every piece", () => assert.equal(total([{ price: 3, count: 2 }]), 6));
`;

const discountCode = `export function withDiscount(price, percent) {
  return Math.round(price * (100 - percent)) / 100;
}
`;

const discountTests = `import assert from "node:assert/strict";
import { test } from "node:test";
import { withDiscount } from "./discount.mjs";

test("takes the discount off", () => assert.equal(withDiscount(20, 10), 18));
`;

export const TASKS = {
  tests: {
    from: "shop",
    to: "codex",
    kind: "code",
    title: "Cover the cart with tests",
    text: "Write tests for total() in cart.mjs: an empty cart, several items and several pieces of one item.",
    check: "npm test",
    workMs: 5000,
    tokens: 38_000,
    report: "Added 3 tests for the cart. All of them pass.",
    files: { "cart.test.mjs": cartTests },
  },
  discount: {
    from: "shop",
    to: "grok",
    kind: "code",
    title: "Add discounts",
    text: "Add withDiscount(price, percent) in discount.mjs, rounded to cents, with a test.",
    check: "npm test",
    workMs: 3500,
    tokens: 24_000,
    report: "Added withDiscount() and its test.",
    files: { "discount.mjs": discountCode, "discount.test.mjs": discountTests },
  },
};

export const FLOW = {
  id: "shop",
  name: "Coffee shop",
  main: "claude-desktop",
  pools: [{ id: "code", name: "code", providers: ["codex", "grok"], pick: "order", decider: "user", ask: false, background: true }],
};

export const USED = { codex: 38 };

export const PROJECTS = {
  "coffee-shop": {
    "package.json": `${JSON.stringify({ name: "coffee-shop", private: true, type: "module", scripts: { test: "node --test" } }, null, 2)}\n`,
    "cart.mjs": "export function total(items) {\n  return items.reduce((sum, { price, count }) => sum + price * count, 0);\n}\n",
  },
  "roastery-api": { "README.md": "# Roastery API\n" },
  "menu-site": { "README.md": "# Menu site\n" },
};

const plan = [
  { content: "Build the cart", status: "completed" },
  { content: "Build the checkout", status: "in_progress" },
  { content: "Add discounts", status: "pending" },
];

export const STEPS = [
  { at: 1000, chapter: "sessions", action: "prompt", session: "shop", text: "Build the checkout" },
  { at: 2500, chapter: "sessions", action: "prompt", session: "api", text: "Add an endpoint for orders" },
  { at: 4000, chapter: "sessions", action: "prompt", session: "site", text: "Translate the menu" },
  { at: 5500, chapter: "sessions", action: "plan", session: "shop", todos: plan },
  { at: 10_000, chapter: "waiting", action: "ask", session: "shop", command: "npm install express" },
  { at: 16_000, chapter: "consent", action: "allow", session: "shop" },
  { at: 20_000, chapter: "handover", action: "send", task: "tests" },
  { at: 33_000, chapter: "accepted", action: "report", task: "tests" },
  { at: 38_000, chapter: "accepted", action: "accept", task: "tests" },
  { at: 41_000, chapter: "limit", action: "show", session: "api", tab: "usage" },
  { at: 43_000, chapter: "limit", action: "limit", session: "api", used: 93 },
  { at: 47_000, chapter: "limit", action: "show", session: "shop", tab: "home" },
  { at: 48_000, chapter: "limit", action: "send", task: "discount" },
  { at: 57_000, chapter: "limit", action: "accept", task: "discount" },
];

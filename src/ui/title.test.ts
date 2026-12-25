import { describe, expect, it } from "vitest";
import { titleOf } from "./title.ts";

const named = (brief: string, extra: object = {}) => titleOf({ brief, text: `${brief}\n\n$ npm test`, ...extra });

describe("titleOf", () => {
  it.each([
    ["Goal: a short Dashboard. PL and EN texts.", "a short Dashboard."],
    ["Cel: krótki pulpit! Teksty PL i EN.", "krótki pulpit!"],
    ["goal:\nFix src/ui/folder.ts in v0.2.0. Then test it.", "Fix src/ui/folder.ts in v0.2.0."],
    ["Test the cart\nFiles: src/cart.ts", "Test the cart"],
    ["The goal: stays inside a sentence", "The goal: stays inside a sentence"],
    ["Goal:", ""],
  ])("names a task without a title after the first sentence of %j", (brief, title) => {
    expect(named(brief)).toBe(title);
  });

  it("cuts a sentence over 80 characters and ends it with an ellipsis", () => {
    expect(named("a".repeat(80))).toBe("a".repeat(80));
    expect(named("a".repeat(81))).toBe(`${"a".repeat(79)}…`);
  });

  it("prefers the title of the sender and falls back to the text of an old task without a brief", () => {
    expect(named("Goal: a cart.", { title: "Cart prices" })).toBe("Cart prices");
    expect(titleOf({ brief: "", text: "Cel: koszyk. Reszta." })).toBe("koszyk.");
  });
});

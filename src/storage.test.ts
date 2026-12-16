import { afterEach, describe, expect, it, vi } from "vitest";
import { readStored, writeStored } from "./storage.ts";

describe("storage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("round-trips values", () => {
    writeStored("key", "value");
    expect(readStored("key")).toBe("value");
  });

  it("survives blocked storage", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => writeStored("key", "value")).not.toThrow();
    expect(readStored("key")).toBeNull();
  });
});

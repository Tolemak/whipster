import { describe, expect, it } from "vitest";
import { addToShift, currentShift, shiftDay } from "./shift.ts";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();

describe("shift", () => {
  it("counts 3 AM as the previous day's night shift", () => {
    expect(shiftDay(at(16, 23))).toBe("2026-12-16");
    expect(shiftDay(at(17, 3))).toBe("2026-12-16");
    expect(shiftDay(at(17, 6))).toBe("2026-12-17");
  });

  it("adds within a shift and starts over in the next one", () => {
    const night = addToShift(currentShift({}, at(16, 23)), "whips", 1, at(16, 23));
    const later = addToShift(night, "whips", 2, at(17, 3));
    expect(later).toEqual({ day: "2026-12-16", auto: 0, allowed: 0, denied: 0, whips: 3, delivered: 0 });
    expect(addToShift(later, "auto", 1, at(17, 9))).toMatchObject({ day: "2026-12-17", auto: 1, whips: 0 });
  });

  it("drops damaged counters", () => {
    const stored = { day: "2026-12-16", auto: "7", whips: -1, allowed: 1.5, denied: 2 };
    expect(currentShift(stored, at(16, 12))).toMatchObject({ auto: 0, whips: 0, allowed: 0, denied: 2 });
  });
});

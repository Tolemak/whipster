import { asObject } from "./json.ts";

export const COUNTERS = ["auto", "allowed", "denied", "whips", "delivered"] as const;
export type Counter = (typeof COUNTERS)[number];

export interface Shift extends Readonly<Record<Counter, number>> {
  readonly day: string;
}

const SHIFT_START_HOUR = 6;

export function shiftDay(now: number): string {
  const date = new Date(now);
  date.setHours(date.getHours() - SHIFT_START_HOUR);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function currentShift(stored: unknown, now: number): Shift {
  const raw = asObject(stored);
  const day = shiftDay(now);
  const counts = COUNTERS.map((key) => {
    const value = raw[key];
    const valid = raw.day === day && typeof value === "number" && Number.isSafeInteger(value) && value > 0;
    return [key, valid ? value : 0] as const;
  });
  return { day, ...(Object.fromEntries(counts) as Record<Counter, number>) };
}

export function addToShift(shift: Shift, counter: Counter, amount: number, now: number): Shift {
  const current = currentShift(shift, now);
  return { ...current, [counter]: current[counter] + amount };
}

import { expect, test } from "vitest";
import { effectiveStatus, type StatusInput } from "../src/status.ts";

// Rows from docs/TESTING.md "Status".
const now = new Date("2026-12-19T10:00:00.000Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
const r = (type: "cut" | "photo", ageMin: number, extra: Partial<StatusInput> = {}): StatusInput => ({
  type,
  createdAt: ago(ageMin),
  stillCount: 0,
  goneCount: 0,
  flagCount: 0,
  ...extra,
});

const rows: [string, StatusInput, string][] = [
  ["cut 44 min", r("cut", 44), "new"],
  ["cut 46 min", r("cut", 46), "unchecked"],
  ["photo 2 h 59 min", r("photo", 179), "new"],
  ["photo 3 h 1 min", r("photo", 181), "unchecked"],
  ["photo 5 h, 1 still 1 hour ago", r("photo", 300, { stillCount: 1, lastStillAt: ago(60) }), "confirmed"],
  ["photo 1 h, 1 gone", r("photo", 60, { goneCount: 1 }), "new"],
  ["photo 1 h, 2 gone", r("photo", 60, { goneCount: 2 }), "gone"],
  // A still vote resets goneCount to 0 (docs/API.md), so "2 gone, then 1 still" is stored like this.
  ["photo 1 h, 2 gone then 1 still", r("photo", 60, { goneCount: 0, stillCount: 1, lastStillAt: ago(1) }), "confirmed"],
  ["photo 1 h, 3 flags", r("photo", 60, { flagCount: 3 }), "hidden"],
  ["cut, cleared", r("cut", 10, { clearedAt: ago(1), flagCount: 3 }), "cleared"],
  ["photo, cleared", r("photo", 600, { clearedAt: ago(1) }), "cleared"],
];

for (const [name, input, expected] of rows) {
  test(`${name} is ${expected}`, () => {
    expect(effectiveStatus(input, now)).toBe(expected);
  });
}

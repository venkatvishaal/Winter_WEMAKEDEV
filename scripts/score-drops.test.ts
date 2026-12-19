import { expect, test } from "vitest";
import { scoreDrops, summary } from "./score-drops.ts";

// Made-up sample rows to test the scorer, not drop test results.
// Wind 3 m/s from 270, height 10 m: strip points east, 22.5 m long, 20 degrees either side.
const SAMPLE = `drop,time_ist,height_m,wind_ms,wind_from_deg,fall_s,landed_m,landed_bearing_deg,inside
1,16:00,10,3,270,5,15,90,yes
2,16:05,10,3,270,4,15,180,no
3,16:10,10,3,270,5,30,90,no
4,16:15,10,3,270,5,15,90,no`;

test("scores sample drops: inside, misses with distance, fall speed, and rows that differ", () => {
  const rows = scoreDrops(SAMPLE);
  expect(rows.map((r) => r.inside)).toEqual([true, false, false, true]);
  expect(rows[0]?.missM).toBe(0);
  expect(rows[1]?.missM).toBeCloseTo(15 * Math.sin((70 * Math.PI) / 180), 0);
  expect(rows[2]?.missM).toBeCloseTo(7.5, 0);
  expect(rows[1]?.fallMs).toBe(2.5);
  const text = summary(rows);
  expect(text).toContain("hits 2 of 4");
  expect(text).toContain("drop 4 (script inside)");
});

test("refuses a file with the wrong columns", () => {
  expect(() => scoreDrops("drop,height\n1,10")).toThrow(/Expected columns/);
});

test("refuses a zero fall time and a blank inside cell", () => {
  const head = SAMPLE.split("\n")[0];
  expect(() => scoreDrops(`${head}\n1,16:00,10,3,270,0,15,90,yes`)).toThrow(/fall_s must be above 0/);
  expect(() => scoreDrops(`${head}\n1,16:00,10,3,270,5,15,90,`)).toThrow(/inside must be yes or no/);
});

import { expect, test } from "vitest";
import { distanceM } from "./geo.ts";

test("one thousandth of a degree of latitude is about 111 m", () => {
  expect(distanceM({ lat: 21.1458, lon: 79.0882 }, { lat: 21.1468, lon: 79.0882 })).toBeCloseTo(111.2, 0);
});

test("same point is 0 m", () => {
  expect(distanceM({ lat: 21, lon: 79 }, { lat: 21, lon: 79 })).toBe(0);
});

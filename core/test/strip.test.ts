import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import { describe, expect, test } from "vitest";
import { computeStrip, downwindBearing } from "../src/strip.ts";

// Expected values copied from docs/TESTING.md "Strip maths". Do not edit them to make a test pass.
const PIN = { lat: 21.1458, lon: 79.0882 };
const DEG = 0.000005;

const sectors = [
  {
    name: "West wind",
    wind: 3,
    from: 270,
    h: 50,
    m: 15,
    drift: 75,
    bearing: 90,
    len: 127.5,
    half: 20,
    mid: [21.1458, 79.089429],
  },
  {
    name: "North wind",
    wind: 3,
    from: 0,
    h: 50,
    m: 15,
    drift: 75,
    bearing: 180,
    len: 127.5,
    half: 20,
    mid: [21.144653, 79.0882],
  },
  {
    name: "Light wind",
    wind: 1.2,
    from: 90,
    h: 30,
    m: 15,
    drift: 18,
    bearing: 270,
    len: 42,
    half: 35,
    mid: [21.1458, 79.087795],
  },
  {
    name: "Strong, high",
    wind: 6,
    from: 225,
    h: 100,
    m: 15,
    drift: 300,
    bearing: 45,
    len: 465,
    half: 20,
    mid: [21.148757, 79.09137],
  },
  {
    name: "Drop test size",
    wind: 3,
    from: 270,
    h: 10,
    m: 0,
    drift: 15,
    bearing: 90,
    len: 22.5,
    half: 20,
    mid: [21.1458, 79.088417],
  },
] as const;

const strip = (windSpeedMs: number, windFromDeg: number, heightM: number, marginM: number) =>
  computeStrip({ ...PIN, windSpeedMs, windFromDeg, heightM, marginM });

describe("sector cases", () => {
  for (const c of sectors) {
    test(c.name, () => {
      const s = strip(c.wind, c.from, c.h, c.m);
      expect(s.kind).toBe("sector");
      expect(s.driftM).toBeCloseTo(c.drift, 1);
      expect(downwindBearing(c.from)).toBe(c.bearing);
      expect(s.lengthM).toBeCloseTo(c.len, 1);
      expect(s.halfAngleDeg).toBe(c.half);
      // Arc point 5 of 9 sits at index 5 in both ring layouts (3 offsets or the pin once).
      const [lon, lat] = s.polygon.coordinates[0]?.[5] ?? [];
      expect(Math.abs((lat ?? 0) - c.mid[0])).toBeLessThan(DEG);
      expect(Math.abs((lon ?? 0) - c.mid[1])).toBeLessThan(DEG);
    });
  }

  test("Calm", () => {
    const s = strip(0.3, 90, 50, 15);
    expect(s.kind).toBe("circle");
    expect(s.driftM).toBeCloseTo(7.5, 1);
    expect(s.lengthM).toBeCloseTo(75, 1);
    expect(s.polygon.coordinates[0]).toHaveLength(33); // 32 points plus the closing point
  });
});

describe("west wind shape", () => {
  const s = strip(3, 270, 50, 15);
  const ring = s.polygon.coordinates[0] ?? [];

  test("arc ends", () => {
    const ends = [ring[1], ring[9]].map((p) => [p?.[1], p?.[0]]);
    expect(ends).toHaveLength(2);
    for (const [lat, lon] of ends) {
      expect(Math.abs((lon ?? 0) - 79.089355)).toBeLessThan(DEG);
      expect(Math.min(Math.abs((lat ?? 0) - 21.146192), Math.abs((lat ?? 0) - 21.145408))).toBeLessThan(DEG);
    }
  });

  test("ring is closed", () => {
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  const points = [
    { where: "60 m east", lat: 21.1458, lon: 79.088779, inside: true },
    { where: "60 m west", lat: 21.1458, lon: 79.087621, inside: false },
    { where: "60 m north", lat: 21.14634, lon: 79.0882, inside: false },
    { where: "140 m east", lat: 21.1458, lon: 79.08955, inside: false },
  ];
  for (const p of points) {
    test(`${p.where} is ${p.inside ? "inside" : "outside"}`, () => {
      expect(booleanPointInPolygon([p.lon, p.lat], s.polygon)).toBe(p.inside);
    });
  }
});

test("unknown wind gives the calm circle", () => {
  const s = computeStrip({ ...PIN, windSpeedMs: null, windFromDeg: null, heightM: 50 });
  expect(s.kind).toBe("circle");
  expect(s.lengthM).toBe(75);
});

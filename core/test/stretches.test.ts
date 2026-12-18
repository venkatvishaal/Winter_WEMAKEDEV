import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { displayName, nearbyStretches, photoStretch, stretchesHit } from "../src/stretches.ts";
import { computeStrip } from "../src/strip.ts";
import type { GeoPolygon, RoadSegment } from "../src/types.ts";

// A 0.001 degree square (about 100 m by 111 m) near the Nagpur centre.
const square: GeoPolygon = {
  type: "Polygon",
  coordinates: [
    [
      [79.088, 21.145],
      [79.089, 21.145],
      [79.089, 21.146],
      [79.088, 21.146],
      [79.088, 21.145],
    ],
  ],
};

const seg = (id: string, coords: [number, number][], isFlyover = true): RoadSegment => ({
  id,
  stretchId: `s-${id}`,
  name: id,
  isFlyover,
  coords,
});

describe("stretchesHit", () => {
  test("a segment crossing the edge is hit", () => {
    expect(
      stretchesHit(square, [
        seg("cross", [
          [79.0875, 21.1455],
          [79.0885, 21.1455],
        ]),
      ]),
    ).toEqual(["s-cross"]);
  });

  test("a segment touching a corner is hit", () => {
    expect(
      stretchesHit(square, [
        seg("touch", [
          [79.0875, 21.1445],
          [79.088, 21.145],
        ]),
      ]),
    ).toEqual(["s-touch"]);
  });

  test("a near miss is not hit", () => {
    expect(
      stretchesHit(square, [
        seg("miss", [
          [79.0875, 21.1445],
          [79.08799, 21.14499],
        ]),
      ]),
    ).toEqual([]);
  });

  test("a segment wholly inside is hit", () => {
    expect(
      stretchesHit(square, [
        seg("in", [
          [79.0884, 21.1454],
          [79.0886, 21.1456],
        ]),
      ]),
    ).toEqual(["s-in"]);
  });

  test("ids are unique", () => {
    const a = seg("a", [
      [79.0884, 21.1454],
      [79.0886, 21.1456],
    ]);
    expect(stretchesHit(square, [a, { ...a, id: "a2" }])).toEqual(["s-a"]);
  });
});

describe("photoStretch", () => {
  const fly = seg(
    "fly",
    [
      [79.088, 21.145],
      [79.089, 21.145],
    ],
    true,
  );
  const road = seg(
    "road",
    [
      [79.088, 21.1452],
      [79.089, 21.1452],
    ],
    false,
  );

  test("matches the nearest segment on the same level", () => {
    expect(photoStretch(21.1453, 79.0885, "flyover", [fly, road])).toBe("s-fly"); // about 33 m north of the flyover
    expect(photoStretch(21.1453, 79.0885, "below", [fly, road])).toBe("s-road");
  });

  test("nothing within 40 m gives null", () => {
    expect(photoStretch(21.1455, 79.0885, "flyover", [fly])).toBeNull(); // about 56 m away
  });
});

test("one strip against all of data/roads.json takes under 50 ms", () => {
  const roads = JSON.parse(readFileSync(new URL("../../data/roads.json", import.meta.url), "utf8")) as RoadSegment[];
  const strip = computeStrip({ lat: 21.1458, lon: 79.0882, windSpeedMs: 6, windFromDeg: 225, heightM: 100 });
  stretchesHit(strip.polygon, roads); // warm up
  const t = performance.now();
  const hit = stretchesHit(strip.polygon, roads);
  const ms = performance.now() - t;
  console.log(`roads.json: ${roads.length} segments, ${hit.length} stretches hit, ${ms.toFixed(1)} ms`);
  expect(ms).toBeLessThan(50);
});

describe("nearbyStretches and displayName", () => {
  const named = seg("named", [
    [79.088, 21.145],
    [79.089, 21.145],
  ]);
  const far = seg("far", [
    [79.1, 21.145],
    [79.101, 21.145],
  ]);
  const unnamed = {
    ...seg("u", [
      [79.0885, 21.1455],
      [79.0886, 21.1456],
    ]),
    name: "Unnamed road",
  };

  test("lists named roads within 150 m, nearest first, and skips unnamed ones", () => {
    expect(nearbyStretches(21.1453, 79.0885, [far, unnamed, named])).toEqual([
      { id: "s-named", name: "named", isFlyover: true, distanceM: 33 },
    ]);
  });

  test("an unnamed road takes the nearest named road's name", () => {
    expect(displayName(unnamed, [named, unnamed, far])).toBe("Road near named");
    expect(displayName(unnamed, [unnamed, far])).toBe("Unnamed road");
    expect(displayName(named, [named])).toBe("named");
  });
});

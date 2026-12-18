import { expect, test } from "vitest";
import type { RoadSegment } from "./index.ts";

// Sample test for phase 00: proves vitest and the core types run. Real rules arrive in later phases.
test("a road segment keeps GeoJSON [lon, lat] order", () => {
  const seg: RoadSegment = {
    id: "s1",
    stretchId: "flyover-sadar",
    name: "Sadar flyover",
    isFlyover: true,
    coords: [
      [79.08, 21.16],
      [79.081, 21.161],
    ],
  };
  expect(seg.coords[0]?.[0]).toBeGreaterThan(seg.coords[0]?.[1] ?? 0);
});

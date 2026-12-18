import booleanIntersects from "@turf/boolean-intersects";
import { lineString } from "@turf/helpers";
import { EARTH_M } from "./strip.ts";
import type { GeoPolygon, RoadSegment } from "./types.ts";

// docs/API.md "Matching roads".
export const PHOTO_MATCH_M = 40;

type Box = [minLon: number, minLat: number, maxLon: number, maxLat: number];

function bbox(points: [number, number][]): Box {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of points) {
    b[0] = Math.min(b[0], lon);
    b[1] = Math.min(b[1], lat);
    b[2] = Math.max(b[2], lon);
    b[3] = Math.max(b[3], lat);
  }
  return b;
}

/** Segments that touch or cross the polygon. Bounding box first, so most of the city is skipped cheaply. */
export function segmentsHit(polygon: GeoPolygon, segments: RoadSegment[]): RoadSegment[] {
  const p = bbox(polygon.coordinates[0] ?? []);
  return segments.filter((s) => {
    const b = bbox(s.coords);
    if (b[0] > p[2] || b[2] < p[0] || b[1] > p[3] || b[3] < p[1]) return false;
    return booleanIntersects(lineString(s.coords), polygon);
  });
}

/** Unique stretch ids the polygon touches, in first-seen order. */
export function stretchesHit(polygon: GeoPolygon, segments: RoadSegment[]): string[] {
  return [...new Set(segmentsHit(polygon, segments).map((s) => s.stretchId))];
}

/** Metres from a point to a polyline, on a flat local projection (fine at 40 m scale). */
function distanceToLineM(lat: number, lon: number, coords: [number, number][]): number {
  const k = (Math.PI / 180) * EARTH_M;
  const xy = ([x, y]: [number, number]) => [(x - lon) * k * Math.cos((lat * Math.PI) / 180), (y - lat) * k] as const;
  let best = Infinity;
  for (let i = 1; i < coords.length; i++) {
    const [ax, ay] = xy(coords[i - 1] as [number, number]);
    const [bx, by] = xy(coords[i] as [number, number]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** Stretch for a photo: nearest segment within 40 m whose level matches. null shows the photo with no stretch. */
export function photoStretch(
  lat: number,
  lon: number,
  level: "flyover" | "below",
  segments: RoadSegment[],
): string | null {
  let best: { id: string; d: number } | null = null;
  for (const s of segments) {
    if (s.isFlyover !== (level === "flyover")) continue;
    const d = distanceToLineM(lat, lon, s.coords);
    if (d <= PHOTO_MATCH_M && (!best || d < best.d)) best = { id: s.stretchId, d };
  }
  return best?.id ?? null;
}

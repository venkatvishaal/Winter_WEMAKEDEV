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

// Road segments never change after load, so each box is worked out once (same answer, no state that matters).
const boxes = new WeakMap<[number, number][], Box>();
function segBox(coords: [number, number][]): Box {
  let b = boxes.get(coords);
  if (!b) {
    b = bbox(coords);
    boxes.set(coords, b);
  }
  return b;
}

/** Segments that touch or cross the polygon. Bounding box first, so most of the city is skipped cheaply. */
export function segmentsHit(polygon: GeoPolygon, segments: RoadSegment[]): RoadSegment[] {
  const p = bbox(polygon.coordinates[0] ?? []);
  return segments.filter((s) => {
    const b = segBox(s.coords);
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

export const UNNAMED = "Unnamed road";
export const NEAR_ROAD_M = 150;
const NAME_FROM_M = 300;
const NEAR_MAX = 5;

export interface NearRoad {
  id: string;
  name: string;
  isFlyover: boolean;
  distanceM: number;
}

/** Named stretches with a segment within `maxM` of the point, nearest first, at most 5. */
export function nearbyStretches(lat: number, lon: number, segments: RoadSegment[], maxM = NEAR_ROAD_M): NearRoad[] {
  // Cheap degree box before the exact distance; 1 degree of latitude is about 111 km.
  const dLat = maxM / 111_000;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  const best = new Map<string, NearRoad>();
  for (const s of segments) {
    if (s.name === UNNAMED) continue;
    const b = segBox(s.coords);
    if (b[0] > lon + dLon || b[2] < lon - dLon || b[1] > lat + dLat || b[3] < lat - dLat) continue;
    const d = distanceToLineM(lat, lon, s.coords);
    const prev = best.get(s.stretchId);
    if (d <= maxM && (!prev || d < prev.distanceM))
      best.set(s.stretchId, { id: s.stretchId, name: s.name, isFlyover: s.isFlyover, distanceM: Math.round(d) });
  }
  return [...best.values()]
    .sort((a, b) => a.distanceM - b.distanceM || a.name.localeCompare(b.name))
    .slice(0, NEAR_MAX);
}

/** Name to show for a segment's stretch: its own, else "Road near <nearest named road within 300 m>". */
export function displayName(seg: RoadSegment, segments: RoadSegment[]): string {
  if (seg.name !== UNNAMED) return seg.name;
  const [lon, lat] = seg.coords[0] ?? [0, 0];
  const near = nearbyStretches(lat, lon, segments, NAME_FROM_M)[0];
  return near ? `Road near ${near.name}` : UNNAMED;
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

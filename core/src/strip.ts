import type { GeoPolygon, Height, Strip } from "./types.ts";

// The only home of the strip constants. docs/API.md "Strip maths".
// FALL_SPEED_MS and REACH are starting guesses until the drop test; never tune them to fit it.
export const FALL_SPEED_MS = 2;
export const CALM_MS = 0.5;
export const LIGHT_MS = 2;
export const PIN_MARGIN_M = 15;
export const REACH = 1.5;
export const EARTH_M = 6371008.8;
const CALM_RADIUS_M = 60;
const HALF_ANGLE_DEG = 20;
const LIGHT_HALF_ANGLE_DEG = 35;
const ARC_POINTS = 9;
const CIRCLE_POINTS = 32;

export const HEIGHT_M: Record<Height, number> = { low: 30, medium: 50, high: 100 };

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Forecast direction is where the wind comes from; the string drifts the other way. */
export const downwindBearing = (windFromDeg: number) => (windFromDeg + 180) % 360;

/** Point `d` metres from the pin at bearing `b` degrees, as GeoJSON [lon, lat]. */
function offset(lat: number, lon: number, d: number, b: number): [number, number] {
  return [
    lon + deg((d * Math.sin(rad(b))) / (EARTH_M * Math.cos(rad(lat)))),
    lat + deg((d * Math.cos(rad(b))) / EARTH_M),
  ];
}

export interface StripInput {
  lat: number;
  lon: number;
  /** null when the wind is unknown. */
  windSpeedMs: number | null;
  windFromDeg: number | null;
  heightM: number;
  marginM?: number;
}

export function computeStrip({
  lat,
  lon,
  windSpeedMs,
  windFromDeg,
  heightM,
  marginM = PIN_MARGIN_M,
}: StripInput): Strip {
  const driftM = ((windSpeedMs ?? 0) * heightM) / FALL_SPEED_MS;
  const polygon = (ring: [number, number][]): GeoPolygon => ({
    type: "Polygon",
    coordinates: [[...ring, ring[0] as [number, number]]],
  });

  if (windSpeedMs === null || windFromDeg === null || windSpeedMs < CALM_MS) {
    const r = CALM_RADIUS_M + marginM;
    const ring = Array.from({ length: CIRCLE_POINTS }, (_, i) => offset(lat, lon, r, (360 * i) / CIRCLE_POINTS));
    return { kind: "circle", driftM, lengthM: r, halfAngleDeg: 180, polygon: polygon(ring) };
  }

  const bearing = downwindBearing(windFromDeg);
  const lengthM = REACH * driftM + marginM;
  const half = windSpeedMs < LIGHT_MS ? LIGHT_HALF_ANGLE_DEG : HALF_ANGLE_DEG;
  const arc = Array.from({ length: ARC_POINTS }, (_, i) =>
    offset(lat, lon, lengthM, bearing - half + (2 * half * i) / (ARC_POINTS - 1)),
  );
  const ring =
    marginM === 0
      ? [[lon, lat] as [number, number], ...arc]
      : [
          offset(lat, lon, marginM, bearing - 90),
          ...arc,
          offset(lat, lon, marginM, bearing + 90),
          offset(lat, lon, marginM, bearing + 180),
        ];
  return { kind: "sector", driftM, lengthM, halfAngleDeg: half, polygon: polygon(ring) };
}

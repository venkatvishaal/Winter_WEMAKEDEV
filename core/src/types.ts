// Shared shapes from docs/API.md. Our own types use lat/lon; only GeoJSON uses [lon, lat].

/** One piece of road, at most 100 m long, from data/roads.json. See docs/API.md "Matching roads". */
export interface RoadSegment {
  id: string;
  stretchId: string;
  name: string;
  isFlyover: boolean;
  /** GeoJSON order: [lon, lat]. */
  coords: [number, number][];
}

export type Space = "live" | "demo";

/** Result of effectiveStatus. See docs/API.md "Status". */
export type Status = "new" | "confirmed" | "unchecked" | "gone" | "hidden" | "cleared";

/** Kite height choice: low 30 m, medium 50 m (default), high 100 m. */
export type Height = "low" | "medium" | "high";

export interface Wind {
  speedMs: number;
  /** Where the wind comes from, degrees clockwise from north. */
  fromDeg: number;
  /** ISO 8601 UTC time of the forecast. */
  at: string;
  source: "live" | "saved" | "none";
}

export interface GeoPolygon {
  type: "Polygon";
  /** GeoJSON order: [lon, lat]. */
  coordinates: [number, number][][];
}

export interface Strip {
  kind: "sector" | "circle";
  driftM: number;
  lengthM: number;
  halfAngleDeg: number;
  polygon: GeoPolygon;
}

/** A report as the API returns it. Never holds device hashes. */
export interface Report {
  id: string;
  space: Space;
  type: "cut" | "photo";
  lat: number;
  lon: number;
  createdAt: string;
  status: Status;
  stillCount: number;
  goneCount: number;
  mine: boolean;
  /** Cut only. Null until the strip is built (phase 02) or when wind lookup was not attempted. */
  wind?: Wind | null;
  strip?: Strip | null;
  stretchIds: string[];
  /** Cut only: stretch id of the road the rider picked, or null. */
  roadId?: string | null;
  /** Photo only. */
  level?: "flyover" | "below";
  photoUrl?: string;
}

export type Reason = "confirmed_photo" | "new_photo" | "wind_strip" | "unchecked" | "gone" | "hidden";

export interface Stretch {
  id: string;
  name: string;
  isFlyover: boolean;
  reason: Reason;
  reportIds: string[];
  newestAt: string;
}

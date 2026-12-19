// Scores the drop test: npm run score:drops [-- path/to/drops.csv]
// For each drop, draws the strip with computeStrip (margin 0) from the recorded wind and height,
// places the landing point from the measured distance and bearing, and checks inside or outside.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { computeStrip } from "@manja/core";
import booleanPointInPolygon from "@turf/boolean-point-in-polygon";

// Inside or outside depends only on offsets from the drop point, so any origin works; Nagpur keeps it realistic.
const ORIGIN = { lat: 21.1458, lon: 79.0882 };
const COLUMNS = "drop,time_ist,height_m,wind_ms,wind_from_deg,fall_s,landed_m,landed_bearing_deg,inside";
const M_PER_DEG = (6371008.8 * Math.PI) / 180;
const rad = (d: number) => (d * Math.PI) / 180;

export interface DropScore {
  drop: string;
  inside: boolean;
  recorded: boolean;
  missM: number;
  fallMs: number;
}

/** Local east/north metres from the origin. */
const toXY = ([lon, lat]: number[]) => [
  ((lon ?? 0) - ORIGIN.lon) * M_PER_DEG * Math.cos(rad(ORIGIN.lat)),
  ((lat ?? 0) - ORIGIN.lat) * M_PER_DEG,
];

function distToSegment(p: number[], a: number[], b: number[]): number {
  const [px = 0, py = 0] = p;
  const [ax = 0, ay = 0] = a;
  const [bx = 0, by = 0] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

export function scoreDrops(csv: string): DropScore[] {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  if (header?.trim() !== COLUMNS) throw new Error(`Expected columns: ${COLUMNS}`);
  return lines
    .filter((l) => l.trim())
    .map((line, i) => {
      const cells = line.split(",").map((c) => c.trim());
      const n = (col: number, name: string) => {
        const v = Number(cells[col]);
        if (cells[col] === "" || !Number.isFinite(v)) throw new Error(`Row ${i + 2}: ${name} is not a number`);
        return v;
      };
      const heightM = n(2, "height_m");
      const fallS = n(5, "fall_s");
      if (fallS <= 0) throw new Error(`Row ${i + 2}: fall_s must be above 0`);
      const insideCell = (cells[8] ?? "").toLowerCase();
      if (!["yes", "no", "true", "false", "1", "0", "inside", "outside"].includes(insideCell))
        throw new Error(`Row ${i + 2}: inside must be yes or no`);
      const landedM = n(6, "landed_m");
      const bearing = n(7, "landed_bearing_deg");
      const strip = computeStrip({
        ...ORIGIN,
        windSpeedMs: n(3, "wind_ms"),
        windFromDeg: n(4, "wind_from_deg"),
        heightM,
        marginM: 0,
      });
      const landedXY = [landedM * Math.sin(rad(bearing)), landedM * Math.cos(rad(bearing))];
      const [east, north] = landedXY as [number, number];
      const landed = [ORIGIN.lon + east / (M_PER_DEG * Math.cos(rad(ORIGIN.lat))), ORIGIN.lat + north / M_PER_DEG];
      const inside = booleanPointInPolygon(landed, strip.polygon);
      const ring = (strip.polygon.coordinates[0] ?? []).map(toXY);
      const missM = inside
        ? 0
        : Math.min(...ring.slice(1).map((b, k) => distToSegment(landedXY, ring[k] ?? [0, 0], b)));
      return {
        drop: cells[0] ?? String(i + 1),
        inside,
        recorded: ["yes", "true", "1", "inside"].includes(insideCell),
        missM,
        fallMs: heightM / fallS,
      };
    });
}

export function summary(rows: DropScore[]): string {
  const hits = rows.filter((r) => r.inside).length;
  const misses = rows.filter((r) => !r.inside);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  const out = [
    `hits ${hits} of ${rows.length}`,
    `average miss ${avg(misses.map((r) => r.missM)).toFixed(1)} m (over the ${misses.length} misses, distance to the strip edge)`,
    `average fall speed ${avg(rows.map((r) => r.fallMs)).toFixed(2)} m/s`,
  ];
  const differ = rows.filter((r) => r.inside !== r.recorded);
  out.push(
    differ.length
      ? `differs from the inside column: ${differ.map((r) => `drop ${r.drop} (script ${r.inside ? "inside" : "outside"})`).join(", ")}`
      : "matches the inside column for every drop",
  );
  return out.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const rows = scoreDrops(readFileSync(process.argv[2] ?? "data/drop-test.csv", "utf8"));
  console.log(summary(rows));
  process.exit(rows.every((r) => r.inside === r.recorded) ? 0 : 1);
}

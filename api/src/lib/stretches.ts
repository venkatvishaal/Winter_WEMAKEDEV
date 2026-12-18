import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import {
  buildStretches,
  distanceM,
  effectiveStatus,
  mergeSameName,
  NEAR_ROAD_M,
  type RoadSegment,
  type Space,
  segmentsHit,
} from "@manja/core";
import { db, tableName } from "./db.ts";
import { istDay, reportPk } from "./ids.ts";
import type { ReportItem } from "./report.ts";
import { roads, stretchInfo } from "./roads.ts";

/** Reports from today and yesterday in IST, with their effective status. Cleared ones are left out. */
export async function readReports(space: Space, now: Date) {
  const days = [istDay(now), istDay(new Date(now.getTime() - 24 * 3600 * 1000))];
  const pages = await Promise.all(
    days.map((day) =>
      db.send(
        new QueryCommand({
          TableName: tableName(),
          KeyConditionExpression: "pk = :pk",
          ExpressionAttributeValues: { ":pk": reportPk(space, day) },
        }),
      ),
    ),
  );
  // shortcut: one page per day (1 MB), fine for a demo city; paginate if a day ever holds thousands of reports.
  return pages
    .flatMap((p) => (p.Items ?? []) as ReportItem[])
    .map((r) => ({ ...r, stretchIds: r.stretchIds ?? [], status: effectiveStatus(r, now) }))
    .filter((r) => r.status !== "cleared");
}

type Read = Awaited<ReturnType<typeof readReports>>[number];

/** Ranked stretches with the road segments the reports touched, so the web can draw them without roads.json. */
export function stretchesWithLines(items: Read[], now: Date, opts?: { keepFlagged?: boolean }) {
  // shortcut: re-matches every strip on each read (about 3 ms each); store segment ids if reports grow past hundreds.
  const hit = new Map<string, Map<string, RoadSegment>>();
  for (const r of items) {
    // The rider's picked road, or the road a photo matched: its segments near the pin (a segment is at most 100 m long).
    const anchor = r.roadId ?? (r.type === "photo" ? r.stretchIds[0] : undefined);
    const picked = anchor
      ? roads.filter(
          (s) =>
            s.stretchId === anchor &&
            distanceM(r, { lon: s.coords[0]?.[0] ?? 0, lat: s.coords[0]?.[1] ?? 0 }) <= NEAR_ROAD_M + 100,
        )
      : [];
    for (const s of [...picked, ...(r.strip ? segmentsHit(r.strip.polygon, roads) : [])]) {
      if (!hit.has(s.stretchId)) hit.set(s.stretchId, new Map());
      hit.get(s.stretchId)?.set(s.id, s);
    }
  }
  return mergeSameName(
    buildStretches(items, stretchInfo, now, opts).map((s) => ({
      ...s,
      lines: {
        type: "MultiLineString" as const,
        coordinates: [...(hit.get(s.id)?.values() ?? [])].map((x) => x.coords),
      },
    })),
    (into, from) => {
      into.lines = { ...into.lines, coordinates: [...into.lines.coordinates, ...from.lines.coordinates] };
    },
  );
}

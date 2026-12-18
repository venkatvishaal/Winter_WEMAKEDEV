import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { buildStretches, effectiveStatus, type RoadSegment, segmentsHit } from "@manja/core";
import { db, tableName } from "../lib/db.ts";
import { hashDevice } from "../lib/device.ts";
import { type ApiEvent, fail, json, type Reply } from "../lib/http.ts";
import { istDay, reportPk } from "../lib/ids.ts";
import type { ReportItem } from "../lib/report.ts";
import { toPublic } from "../lib/report.ts";
import { roads, stretchInfo } from "../lib/roads.ts";
import { deviceId, space as spaceSchema } from "../lib/schemas.ts";
import { windStatus } from "../lib/wind.ts";

const OFF_RIDER_MAP = new Set(["cleared", "gone", "hidden"]);

// GET /map?space=live. Reads today and yesterday in IST.
export async function map(event: ApiEvent, now: Date): Promise<Reply> {
  const space = spaceSchema.safeParse(event.queryStringParameters?.space ?? "live");
  if (!space.success) return fail(400, "invalid_input", "space must be live or demo");

  const id = deviceId.safeParse(event.headers["x-device-id"]);
  const callerHash = id.success ? await hashDevice(id.data) : undefined;

  const days = [istDay(now), istDay(new Date(now.getTime() - 24 * 3600 * 1000))];
  const [pages, wind] = await Promise.all([
    Promise.all(
      days.map((day) =>
        db.send(
          new QueryCommand({
            TableName: tableName(),
            KeyConditionExpression: "pk = :pk",
            ExpressionAttributeValues: { ":pk": reportPk(space.data, day) },
          }),
        ),
      ),
    ),
    windStatus(now),
  ]);
  // shortcut: one page per day (1 MB), fine for a demo city; paginate if a day ever holds thousands of reports.
  const items = pages
    .flatMap((p) => (p.Items ?? []) as ReportItem[])
    .map((r) => ({ ...r, stretchIds: r.stretchIds ?? [], status: effectiveStatus(r, now) }))
    .filter((r) => !OFF_RIDER_MAP.has(r.status));

  // Only the road segments a strip touched, so the web can mark them without loading data/roads.json.
  // shortcut: re-matches every strip on each read (about 3 ms each); store segment ids if reports grow past hundreds.
  const hit = new Map<string, Map<string, RoadSegment>>();
  for (const r of items) {
    if (!r.strip) continue;
    for (const s of segmentsHit(r.strip.polygon, roads)) {
      if (!hit.has(s.stretchId)) hit.set(s.stretchId, new Map());
      hit.get(s.stretchId)?.set(s.id, s);
    }
  }
  const stretches = buildStretches(items, stretchInfo, now).map((s) => ({
    ...s,
    lines: { type: "MultiLineString", coordinates: [...(hit.get(s.id)?.values() ?? [])].map((x) => x.coords) },
  }));

  return json(200, {
    serverTime: now.toISOString(),
    windStatus: wind,
    reports: items.map((r) => toPublic(r, callerHash)),
    stretches,
  });
}

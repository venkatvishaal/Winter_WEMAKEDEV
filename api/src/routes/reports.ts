import { PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  computeStrip,
  distanceM,
  HEIGHT_M,
  nearbyStretches,
  PIN_MAX_FROM_PHONE_M,
  photoStretch,
  stretchesHit,
} from "@manja/core";
import { db, tableName } from "../lib/db.ts";
import { type ApiEvent, fail, json, type Reply, readBody } from "../lib/http.ts";
import { istDay, newReportId, reportPk } from "../lib/ids.ts";
import { startWrite } from "../lib/limits.ts";
import { photoOk } from "../lib/photos.ts";
import { type ReportItem, toPublic } from "../lib/report.ts";
import { roads } from "../lib/roads.ts";
import { report } from "../lib/schemas.ts";
import { chooseWind } from "../lib/wind.ts";

const WEEK_S = 7 * 24 * 3600;

// POST /reports. Kite cut: choose wind, draw the strip, store the stretches it crosses.
// Photo: check the uploaded object, match the nearest road at the chosen level.
export async function postReport(event: ApiEvent, now: Date): Promise<Reply> {
  const start = await startWrite(event, now);
  if ("reply" in start) return start.reply;
  const input = report.safeParse(readBody(event));
  if (!input.success) return fail(400, "invalid_input", input.error.issues[0]?.message ?? "Invalid body");
  const r = input.data;

  if (r.space === "live") {
    if (!r.device) return fail(400, "invalid_input", "device location is required in live");
    if (distanceM(r, r.device) > PIN_MAX_FROM_PHONE_M)
      return fail(403, "pin_too_far", "The pin must be within 1 km of your phone");
  }

  const reportId = newReportId(now);
  const common = {
    pk: reportPk(r.space, istDay(now)),
    sk: reportId,
    id: reportId,
    space: r.space,
    lat: r.lat,
    lon: r.lon,
    createdAt: now.toISOString(),
    status: "new" as const,
    stillCount: 0,
    goneCount: 0,
    flagCount: 0,
    reporterHash: start.hash,
    expireAt: Math.floor(now.getTime() / 1000) + WEEK_S,
  };

  let item: ReportItem;
  if (r.type === "photo") {
    if (!r.photoKey.startsWith(`${r.space}/`)) return fail(400, "invalid_input", "photoKey is not in this space");
    if (!(await photoOk(r.photoKey)))
      return fail(422, "photo_missing", "Photo not found. Upload it again and post within 5 minutes");
    const stretch = photoStretch(r.lat, r.lon, r.level, roads);
    item = { ...common, type: "photo", level: r.level, photoKey: r.photoKey, stretchIds: stretch ? [stretch] : [] };
  } else {
    // The picked road must be one GET /roads/near offers for this pin.
    if (r.roadId && !nearbyStretches(r.lat, r.lon, roads).some((n) => n.id === r.roadId))
      return fail(400, "invalid_input", "roadId is not a road near the pin");

    const wind = await chooseWind(r.lat, r.lon, now);
    const known = wind.source !== "none";
    const strip = computeStrip({
      lat: r.lat,
      lon: r.lon,
      windSpeedMs: known ? wind.speedMs : null,
      windFromDeg: known ? wind.fromDeg : null,
      heightM: HEIGHT_M[r.height],
    });
    item = {
      ...common,
      type: "cut",
      height: r.height,
      wind,
      strip,
      roadId: r.roadId ?? null,
      // The rider's road comes first and stays even if the strip misses it.
      stretchIds: [...new Set([...(r.roadId ? [r.roadId] : []), ...stretchesHit(strip.polygon, roads)])],
    };
  }
  await db.send(new PutCommand({ TableName: tableName(), Item: item }));

  return json(201, { report: await toPublic(item, start.hash, now) });
}

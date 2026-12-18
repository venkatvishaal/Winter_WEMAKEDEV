import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { computeStrip, distanceM, HEIGHT_M, nearbyStretches, PIN_MAX_FROM_PHONE_M, stretchesHit } from "@manja/core";
import { db, tableName } from "../lib/db.ts";
import { hashDevice } from "../lib/device.ts";
import { type ApiEvent, fail, json, type Reply } from "../lib/http.ts";
import { istDay, newReportId, reportPk } from "../lib/ids.ts";
import { type ReportItem, toPublic } from "../lib/report.ts";
import { roads } from "../lib/roads.ts";
import { cutReport, deviceId } from "../lib/schemas.ts";
import { chooseWind } from "../lib/wind.ts";

const WEEK_S = 7 * 24 * 3600;

// POST /reports. Kite cut: choose wind, draw the strip, store the stretches it crosses.
export async function postReport(event: ApiEvent, now: Date): Promise<Reply> {
  const id = deviceId.safeParse(event.headers["x-device-id"]);
  if (!id.success) return fail(400, "invalid_input", "X-Device-Id header must be a UUID");

  let raw: unknown;
  try {
    raw = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : (event.body ?? ""));
  } catch {
    return fail(400, "invalid_input", "Body must be JSON");
  }
  const input = cutReport.safeParse(raw);
  if (!input.success) return fail(400, "invalid_input", input.error.issues[0]?.message ?? "Invalid body");
  const r = input.data;

  if (r.space === "live") {
    if (!r.device) return fail(400, "invalid_input", "device location is required in live");
    if (distanceM(r, r.device) > PIN_MAX_FROM_PHONE_M)
      return fail(403, "pin_too_far", "The pin must be within 1 km of your phone");
  }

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

  const reportId = newReportId(now);
  const item: ReportItem = {
    pk: reportPk(r.space, istDay(now)),
    sk: reportId,
    id: reportId,
    space: r.space,
    type: "cut",
    lat: r.lat,
    lon: r.lon,
    height: r.height,
    createdAt: now.toISOString(),
    status: "new",
    stillCount: 0,
    goneCount: 0,
    flagCount: 0,
    wind,
    strip,
    roadId: r.roadId ?? null,
    // The rider's road comes first and stays even if the strip misses it.
    stretchIds: [...new Set([...(r.roadId ? [r.roadId] : []), ...stretchesHit(strip.polygon, roads)])],
    reporterHash: await hashDevice(id.data),
    expireAt: Math.floor(now.getTime() / 1000) + WEEK_S,
  };
  await db.send(new PutCommand({ TableName: tableName(), Item: item }));

  return json(201, { report: toPublic(item, item.reporterHash) });
}

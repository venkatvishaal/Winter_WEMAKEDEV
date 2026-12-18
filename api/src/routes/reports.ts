import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { distanceM, PIN_MAX_FROM_PHONE_M } from "@manja/core";
import { db, tableName } from "../lib/db.ts";
import { hashDevice } from "../lib/device.ts";
import { type ApiEvent, fail, json, type Reply } from "../lib/http.ts";
import { istDay, newReportId, reportPk } from "../lib/ids.ts";
import { type ReportItem, toPublic } from "../lib/report.ts";
import { cutReport, deviceId } from "../lib/schemas.ts";

const WEEK_S = 7 * 24 * 3600;

// POST /reports. Phase 01: kite cut only, no strip yet.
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
    wind: null,
    strip: null,
    stretchIds: [],
    reporterHash: await hashDevice(id.data),
    expireAt: Math.floor(now.getTime() / 1000) + WEEK_S,
  };
  await db.send(new PutCommand({ TableName: tableName(), Item: item }));

  return json(201, { report: toPublic(item, item.reporterHash) });
}

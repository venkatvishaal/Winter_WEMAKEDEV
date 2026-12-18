import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { buildStretches, minutesToClear } from "@manja/core";
import { makeToken, passcodeOk, requireCrew } from "../lib/crew.ts";
import { db, tableName } from "../lib/db.ts";
import { hashDevice } from "../lib/device.ts";
import { type ApiEvent, fail, json, type Reply, readBody } from "../lib/http.ts";
import { countWrite } from "../lib/limits.ts";
import { photoOk } from "../lib/photos.ts";
import { findReport, toPublic } from "../lib/report.ts";
import { clear, crewSession, reportId, space as spaceSchema } from "../lib/schemas.ts";
import { readReports, stretchesWithLines } from "../lib/stretches.ts";

// docs/API.md "Limits": 5 passcode attempts per IP address in 10 minutes.
export const PASSCODE_TRIES = 5;

// POST /crew/session. Every try counts, right or wrong, so guessing stays slow.
export async function postSession(event: ApiEvent, now: Date): Promise<Reply> {
  const ip = event.requestContext?.http?.sourceIp ?? "unknown";
  if (!(await countWrite("pass", await hashDevice(ip), now, PASSCODE_TRIES)))
    return fail(429, "slow_down", "Too many sign-in tries. Try again in 10 minutes");
  const input = crewSession.safeParse(readBody(event));
  if (!input.success) return fail(400, "invalid_input", "passcode is required");
  if (!(await passcodeOk(input.data.passcode))) return fail(401, "crew_sign_in", "Wrong passcode");
  return json(200, await makeToken(now));
}

// GET /crew/list?space=live. Every open report, gone and hidden included, on ranked stretches.
export async function crewList(event: ApiEvent, now: Date): Promise<Reply> {
  const denied = await requireCrew(event, now);
  if (denied) return denied;
  const space = spaceSchema.safeParse(event.queryStringParameters?.space ?? "live");
  if (!space.success) return fail(400, "invalid_input", "space must be live or demo");

  const items = await readReports(space.data, now);
  const stretches = stretchesWithLines(items, now, { keepFlagged: true });
  // Reports on no known road go last as one "other" row; buildStretches still picks its reason.
  const placed = new Set(stretches.flatMap((s) => s.reportIds));
  const loose = items.filter((r) => !placed.has(r.id));
  const other = buildStretches(
    loose.map((r) => ({ ...r, stretchIds: [OTHER.id] })),
    () => OTHER,
    now,
    { keepFlagged: true },
  ).map((s) => ({ ...s, lines: { type: "MultiLineString" as const, coordinates: [] } }));

  const pub = new Map(await Promise.all(items.map(async (r) => [r.id, await toPublic(r, undefined, now)] as const)));
  return json(200, {
    serverTime: now.toISOString(),
    stretches: [...stretches, ...other].map((s, i) => ({
      ...s,
      rank: i + 1,
      reports: s.reportIds.flatMap((id) => pub.get(id) ?? []),
    })),
  });
}

const OTHER = { id: "other", name: "Away from known roads", isFlyover: false };

// POST /crew/reports/{id}/clear. Closes a report once; a second clear is 409 closed.
export async function clearReport(event: ApiEvent, now: Date): Promise<Reply> {
  const denied = await requireCrew(event, now);
  if (denied) return denied;
  const id = reportId.safeParse(event.pathParameters?.id);
  if (!id.success) return fail(404, "not_found", "Unknown report");
  const input = clear.safeParse(readBody(event) ?? {});
  if (!input.success) return fail(400, "invalid_input", input.error.issues[0]?.message ?? "Invalid body");
  const report = await findReport(id.data);
  if (!report) return fail(404, "not_found", "Unknown report");
  const closed = fail(409, "closed", "This report is already cleared");
  if (report.clearedAt) return closed;

  const { photoKey } = input.data;
  if (photoKey) {
    if (!photoKey.startsWith(`${report.space}/after/`))
      return fail(400, "invalid_input", "photoKey is not in this space");
    if (!(await photoOk(photoKey)))
      return fail(422, "photo_missing", "Photo not found. Upload it again and clear within 5 minutes");
  }
  const others = await readReports(report.space, now);
  const fields = {
    clearedAt: now.toISOString(),
    minutesToClear: minutesToClear({ ...report, stretchIds: report.stretchIds ?? [] }, others, now),
    ...(photoKey ? { afterPhotoKey: photoKey } : {}),
  };
  try {
    await db.send(
      new UpdateCommand({
        TableName: tableName(),
        Key: { pk: report.pk, sk: report.sk },
        UpdateExpression: `SET ${Object.keys(fields)
          .map((k) => `${k} = :${k}`)
          .join(", ")}`,
        ConditionExpression: "attribute_exists(pk) AND (attribute_not_exists(clearedAt) OR clearedAt = :null)",
        ExpressionAttributeValues: {
          ":null": null,
          ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [`:${k}`, v])),
        },
      }),
    );
  } catch (e) {
    if ((e as Error).name === "ConditionalCheckFailedException") return closed;
    throw e;
  }
  return json(200, { report: await toPublic({ ...report, ...fields }, undefined, now) });
}

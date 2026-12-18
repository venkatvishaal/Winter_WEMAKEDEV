import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { db, tableName } from "../lib/db.ts";
import { hashDevice } from "../lib/device.ts";
import { type ApiEvent, fail, json, type Reply } from "../lib/http.ts";
import { istDay, reportPk } from "../lib/ids.ts";
import type { ReportItem } from "../lib/report.ts";
import { toPublic } from "../lib/report.ts";
import { deviceId, space as spaceSchema } from "../lib/schemas.ts";

// GET /map?space=live. Reads today and yesterday in IST.
export async function map(event: ApiEvent, now: Date): Promise<Reply> {
  const space = spaceSchema.safeParse(event.queryStringParameters?.space ?? "live");
  if (!space.success) return fail(400, "invalid_input", "space must be live or demo");

  const id = deviceId.safeParse(event.headers["x-device-id"]);
  const callerHash = id.success ? await hashDevice(id.data) : undefined;

  const days = [istDay(now), istDay(new Date(now.getTime() - 24 * 3600 * 1000))];
  const pages = await Promise.all(
    days.map((day) =>
      db.send(
        new QueryCommand({
          TableName: tableName(),
          KeyConditionExpression: "pk = :pk",
          ExpressionAttributeValues: { ":pk": reportPk(space.data, day) },
        }),
      ),
    ),
  );
  // shortcut: one page per day (1 MB), fine for a demo city; paginate if a day ever holds thousands of reports.
  const reports = pages.flatMap((p) => (p.Items ?? []) as ReportItem[]).map((r) => toPublic(r, callerHash));

  return json(200, { serverTime: now.toISOString(), windStatus: null, reports, stretches: [] });
}

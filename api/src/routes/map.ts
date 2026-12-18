import { hashDevice } from "../lib/device.ts";
import { type ApiEvent, fail, json, type Reply } from "../lib/http.ts";
import { toPublic } from "../lib/report.ts";
import { deviceId, space as spaceSchema } from "../lib/schemas.ts";
import { readReports, stretchesWithLines } from "../lib/stretches.ts";
import { windStatus } from "../lib/wind.ts";

// GET /map?space=live. Reads today and yesterday in IST. Gone and hidden reports stay off the rider map.
export async function map(event: ApiEvent, now: Date): Promise<Reply> {
  const space = spaceSchema.safeParse(event.queryStringParameters?.space ?? "live");
  if (!space.success) return fail(400, "invalid_input", "space must be live or demo");

  const id = deviceId.safeParse(event.headers["x-device-id"]);
  const callerHash = id.success ? await hashDevice(id.data) : undefined;

  const [all, wind] = await Promise.all([readReports(space.data, now), windStatus(now)]);
  const items = all.filter((r) => r.status !== "gone" && r.status !== "hidden");

  return json(200, {
    serverTime: now.toISOString(),
    windStatus: wind,
    reports: await Promise.all(items.map((r) => toPublic(r, callerHash, now))),
    stretches: stretchesWithLines(items, now),
  });
}

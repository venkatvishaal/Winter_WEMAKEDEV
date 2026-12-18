import { nearbyStretches } from "@manja/core";
import { type ApiEvent, fail, json, type Reply } from "../lib/http.ts";
import { roads } from "../lib/roads.ts";
import { point } from "../lib/schemas.ts";

// GET /roads/near?lat=..&lon=.. Named roads near a pin, for the road picker.
export async function roadsNear(event: ApiEvent): Promise<Reply> {
  const q = point.safeParse(event.queryStringParameters ?? {});
  if (!q.success) return fail(400, "invalid_input", "lat and lon must be numbers");
  return json(200, { roads: nearbyStretches(q.data.lat, q.data.lon, roads) });
}

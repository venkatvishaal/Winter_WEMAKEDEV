import { type ApiEvent, fail, type Reply } from "../lib/http.ts";
import { clearReport, crewList, postSession } from "../routes/crew.ts";
import { health } from "../routes/health.ts";
import { map } from "../routes/map.ts";
import { postReport } from "../routes/reports.ts";
import { roadsNear } from "../routes/roads.ts";
import { postUpload } from "../routes/uploads.ts";
import { postFlag, postVote } from "../routes/votes.ts";

type Route = (event: ApiEvent, now: Date) => Promise<Reply>;

const routes: Record<string, Route> = {
  "GET /health": health,
  "GET /map": map,
  "POST /reports": postReport,
  "GET /roads/near": roadsNear,
  "POST /uploads": postUpload,
  "POST /reports/{id}/votes": postVote,
  "POST /reports/{id}/flags": postFlag,
  "POST /crew/session": postSession,
  "GET /crew/list": crewList,
  "POST /crew/reports/{id}/clear": clearReport,
};

export async function handler(event: ApiEvent): Promise<Reply> {
  const route = routes[event.routeKey];
  let reply: Reply;
  try {
    reply = route ? await route(event, new Date()) : fail(404, "not_found", "Unknown route");
  } catch (e) {
    console.error(JSON.stringify({ route: event.routeKey, error: (e as Error).name }));
    reply = fail(500, "server_error", "Something went wrong");
  }
  // Never log device ids, coordinates or IP addresses.
  console.log(JSON.stringify({ route: event.routeKey, status: reply.statusCode }));
  return reply;
}

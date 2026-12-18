import { ulid } from "ulid";
import { requireCrew } from "../lib/crew.ts";
import { type ApiEvent, fail, json, type Reply, readBody } from "../lib/http.ts";
import { startWrite } from "../lib/limits.ts";
import { uploadForm } from "../lib/photos.ts";
import { upload } from "../lib/schemas.ts";

// POST /uploads. A signed form for one JPEG; the key is chosen here, never by the phone.
export async function postUpload(event: ApiEvent, now: Date): Promise<Reply> {
  const start = await startWrite(event, now);
  if ("reply" in start) return start.reply;
  const input = upload.safeParse(readBody(event));
  if (!input.success) return fail(400, "invalid_input", input.error.issues[0]?.message ?? "Invalid body");
  if (input.data.purpose === "after") {
    const denied = await requireCrew(event, now);
    if (denied) return denied;
  }

  const photoKey = `${input.data.space}/${input.data.purpose}/${ulid(now.getTime())}.jpg`;
  const { url, fields } = await uploadForm(photoKey);
  return json(200, { url, fields, photoKey });
}

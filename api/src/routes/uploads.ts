import { ulid } from "ulid";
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
  // shortcut: crew tokens arrive in phase 04; until then nobody may upload an "after" photo.
  if (input.data.purpose === "after") return fail(401, "crew_sign_in", "Crew sign-in needed");

  const photoKey = `${input.data.space}/before/${ulid(now.getTime())}.jpg`;
  const { url, fields } = await uploadForm(photoKey);
  return json(200, { url, fields, photoKey });
}

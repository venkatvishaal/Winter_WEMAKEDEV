import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { secret } from "./device.ts";
import { type ApiEvent, fail, type Reply } from "./http.ts";

export const TOKEN_MS = 12 * 3600 * 1000;

const sha = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time passcode check. Hashing first makes both sides the same length. */
export async function passcodeOk(given: string): Promise<boolean> {
  return timingSafeEqual(sha(given), sha(await secret("crew-passcode")));
}

const sign = async (expiresAt: string) =>
  createHmac("sha256", await secret("session-secret"))
    .update(expiresAt)
    .digest("hex");

/** Token `<expiresAt>.<HMAC-SHA256(expiresAt)>`, valid 12 hours. docs/API.md "POST /crew/session". */
export async function makeToken(now: Date): Promise<{ token: string; expiresAt: string }> {
  const expiresAt = new Date(now.getTime() + TOKEN_MS).toISOString();
  return { token: `${expiresAt}.${await sign(expiresAt)}`, expiresAt };
}

/** Null if the Bearer token is valid and unexpired, else a 401 crew_sign_in reply. */
export async function requireCrew(event: ApiEvent, now: Date): Promise<Reply | null> {
  const denied = fail(401, "crew_sign_in", "Crew sign-in needed");
  const token = /^Bearer (.+)$/.exec(event.headers.authorization ?? "")?.[1] ?? "";
  const dot = token.lastIndexOf(".");
  if (dot < 1) return denied;
  const expiresAt = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), "hex");
  const want = Buffer.from(await sign(expiresAt), "hex");
  if (mac.length !== want.length || !timingSafeEqual(mac, want)) return denied;
  const exp = Date.parse(expiresAt);
  return Number.isNaN(exp) || exp <= now.getTime() ? denied : null;
}

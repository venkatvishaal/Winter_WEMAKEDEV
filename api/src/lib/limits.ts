import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { db, tableName } from "./db.ts";
import { hashDevice } from "./device.ts";
import { type ApiEvent, fail, type Reply } from "./http.ts";
import { deviceId } from "./schemas.ts";

// docs/API.md "Limits": 10 writes per phone in 10 minutes, across uploads, reports, votes and flags.
export const WRITES_PER_WINDOW = 10;
const WINDOW_MS = 10 * 60_000;

/** Count one write in this 10 minute bucket. False once the caller is over `max`. */
export async function countWrite(kind: string, hash: string, now: Date, max = WRITES_PER_WINDOW): Promise<boolean> {
  const bucket = Math.floor(now.getTime() / WINDOW_MS);
  try {
    await db.send(
      new UpdateCommand({
        TableName: tableName(),
        Key: { pk: `C#${kind}#${hash}`, sk: String(bucket) },
        UpdateExpression: "ADD #c :one SET expireAt = :exp",
        ConditionExpression: "attribute_not_exists(#c) OR #c < :max",
        ExpressionAttributeNames: { "#c": "count" },
        ExpressionAttributeValues: {
          ":one": 1,
          ":max": max,
          ":exp": Math.floor(((bucket + 2) * WINDOW_MS) / 1000),
        },
      }),
    );
    return true;
  } catch (e) {
    if ((e as Error).name === "ConditionalCheckFailedException") return false;
    throw e;
  }
}

/** Start of every public write: a valid X-Device-Id and room under the limit. Returns the device hash or an error reply. */
export async function startWrite(event: ApiEvent, now: Date): Promise<{ hash: string } | { reply: Reply }> {
  const id = deviceId.safeParse(event.headers["x-device-id"]);
  if (!id.success) return { reply: fail(400, "invalid_input", "X-Device-Id header must be a UUID") };
  const hash = await hashDevice(id.data);
  if (!(await countWrite("write", hash, now)))
    return { reply: fail(429, "slow_down", "Too many posts from this phone. Try again in a few minutes") };
  return { hash };
}

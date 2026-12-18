import { BatchGetCommand } from "@aws-sdk/lib-dynamodb";
import { effectiveStatus, type Report } from "@manja/core";
import { db, tableName } from "./db.ts";
import { reportPk } from "./ids.ts";
import { photoUrl } from "./photos.ts";

/** Report as stored in DynamoDB: the public fields plus private ones. */
export type ReportItem = Omit<Report, "mine" | "photoUrl"> & {
  pk: string;
  sk: string;
  reporterHash: string;
  flagCount: number;
  height?: string;
  photoKey?: string;
  lastStillAt?: string | null;
  clearedAt?: string | null;
  minutesToClear?: number;
  afterPhotoKey?: string;
  expireAt: number;
};

/** Public view with the effective status and a 15 minute photo link. Never returns device hashes or table keys. */
export async function toPublic(item: ReportItem, callerHash: string | undefined, now: Date): Promise<Report> {
  const { pk: _pk, sk: _sk, reporterHash, flagCount: _f, height: _h, expireAt: _e, photoKey, ...rest } = item;
  return {
    ...rest,
    status: effectiveStatus(item, now),
    mine: callerHash !== undefined && callerHash === reporterHash,
    ...(photoKey ? { photoUrl: await photoUrl(photoKey) } : {}),
  };
}

/** Find a report by id. The id carries the day; the vote and flag bodies carry no space, so both are tried. */
export async function findReport(id: string): Promise<ReportItem | undefined> {
  const day = id.slice(0, 8);
  const res = await db.send(
    new BatchGetCommand({
      RequestItems: {
        [tableName()]: { Keys: ["live", "demo"].map((space) => ({ pk: reportPk(space, day), sk: id })) },
      },
    }),
  );
  return res.Responses?.[tableName()]?.[0] as ReportItem | undefined;
}

import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { distanceM } from "@manja/core";
import { db, tableName } from "../lib/db.ts";
import { type ApiEvent, fail, json, type Reply, readBody } from "../lib/http.ts";
import { startWrite } from "../lib/limits.ts";
import { findReport, type ReportItem, toPublic } from "../lib/report.ts";
import { flag, reportId, vote } from "../lib/schemas.ts";

// docs/API.md "403 too_far": live votes from within 300 m, with accuracy of 100 m or better.
const VOTE_MAX_M = 300;
const VOTE_MAX_ACCURACY_M = 100;

type Change = { set: Partial<ReportItem>; update: string; values: Record<string, unknown> };
/** The `V#<id>` item to put, and its condition: no item yet, or the earlier vote unchanged since it was read. */
type Mark = { sk: string; fields?: Record<string, string>; prior?: string };

/**
 * One vote or flag: put the phone's `V#<id>` item and update the report, in one transaction.
 * The report must exist and not be cleared.
 */
async function record(hash: string, item: ReportItem, mark: Mark, change: Change, now: Date): Promise<Reply> {
  const priorCheck = mark.prior
    ? { ConditionExpression: "vote = :prior", ExpressionAttributeValues: { ":prior": mark.prior } }
    : { ConditionExpression: "attribute_not_exists(pk)" };
  try {
    await db.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: tableName(),
              Item: { pk: `V#${item.id}`, sk: mark.sk, ...mark.fields, at: now.toISOString(), expireAt: item.expireAt },
              ...priorCheck,
            },
          },
          {
            Update: {
              TableName: tableName(),
              Key: { pk: item.pk, sk: item.sk },
              UpdateExpression: change.update,
              ConditionExpression: "attribute_exists(pk) AND attribute_not_exists(clearedAt)",
              ExpressionAttributeValues: change.values,
            },
          },
        ],
      }),
    );
  } catch (e) {
    const reasons = (e as { CancellationReasons?: { Code?: string }[] }).CancellationReasons;
    if (reasons?.[0]?.Code === "ConditionalCheckFailed")
      return fail(409, "already_voted", "This phone has already sent this");
    if (reasons?.[1]?.Code === "ConditionalCheckFailed") return fail(409, "closed", "This report is already cleared");
    throw e;
  }
  // The reply is worked out from what we read plus our change; /map always reads the stored truth.
  return json(200, { report: await toPublic({ ...item, ...change.set }, hash, now) });
}

/** Shared start for votes and flags: limit, valid id, report found and open. */
async function load(event: ApiEvent, now: Date): Promise<{ hash: string; item: ReportItem } | { reply: Reply }> {
  const start = await startWrite(event, now);
  if ("reply" in start) return start;
  const id = reportId.safeParse(event.pathParameters?.id);
  if (!id.success) return { reply: fail(404, "not_found", "Unknown report") };
  const item = await findReport(id.data);
  if (!item) return { reply: fail(404, "not_found", "Unknown report") };
  if (item.clearedAt) return { reply: fail(409, "closed", "This report is already cleared") };
  return { hash: start.hash, item };
}

// POST /reports/{id}/votes. One vote per phone, the latest counts. A `still` resets goneCount.
export async function postVote(event: ApiEvent, now: Date): Promise<Reply> {
  const loaded = await load(event, now);
  if ("reply" in loaded) return loaded.reply;
  const { hash, item } = loaded;
  const input = vote.safeParse(readBody(event));
  if (!input.success) return fail(400, "invalid_input", input.error.issues[0]?.message ?? "Invalid body");
  const v = input.data;

  if (item.reporterHash === hash) return fail(403, "own_report", "You cannot vote on your own report");
  if (item.space === "live") {
    if (!v.device) return fail(400, "invalid_input", "device location is required in live");
    if (v.device.accuracyM > VOTE_MAX_ACCURACY_M || distanceM(item, v.device) > VOTE_MAX_M)
      return fail(403, "too_far", "Go within 300 m of the report to vote");
  }

  const sk = `vote#${hash}`;
  const old = (await db.send(new GetCommand({ TableName: tableName(), Key: { pk: `V#${item.id}`, sk } }))).Item;
  const prior = old?.vote as string | undefined;
  // A gone vote at or before the last still was wiped by that reset, so it may be cast again (ISO strings compare in order).
  const wiped = prior === "gone" && !!item.lastStillAt && String(old?.at) <= item.lastStillAt;
  if (prior === v.vote && !wiped) return fail(409, "already_voted", "This phone has already sent this");

  const at = now.toISOString();
  const change: Change =
    v.vote === "still"
      ? {
          // Also covers a switch from gone: the reset wipes that gone vote with the rest.
          set: { stillCount: item.stillCount + 1, goneCount: 0, lastStillAt: at },
          update: "ADD stillCount :one SET goneCount = :zero, lastStillAt = :at",
          values: { ":one": 1, ":zero": 0, ":at": at },
        }
      : prior === "still"
        ? {
            set: { stillCount: item.stillCount - 1, goneCount: item.goneCount + 1 },
            update: "ADD stillCount :minus, goneCount :one",
            values: { ":one": 1, ":minus": -1 },
          }
        : { set: { goneCount: item.goneCount + 1 }, update: "ADD goneCount :one", values: { ":one": 1 } };
  return record(hash, item, { sk, fields: { vote: v.vote }, prior }, change, now);
}

// POST /reports/{id}/flags. One flag per phone; three flags hide a report.
export async function postFlag(event: ApiEvent, now: Date): Promise<Reply> {
  const loaded = await load(event, now);
  if ("reply" in loaded) return loaded.reply;
  if (!flag.safeParse(readBody(event) ?? {}).success) return fail(400, "invalid_input", "Body must be {}");
  const { hash, item } = loaded;
  return record(
    hash,
    item,
    { sk: `flag#${hash}` },
    { set: { flagCount: (item.flagCount ?? 0) + 1 }, update: "ADD flagCount :one", values: { ":one": 1 } },
    now,
  );
}

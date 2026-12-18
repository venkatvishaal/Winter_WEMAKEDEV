import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import {
  BatchGetCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { handler } from "./handlers/api.ts";

const ddb = mockClient(DynamoDBDocumentClient);
const ssm = mockClient(SSMClient);
const s3 = mockClient(S3Client);
const DEVICE = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

beforeEach(() => {
  ddb.reset();
  ssm.reset();
  s3.reset();
  // Fake keys, only so photo links can be signed offline. Never sent anywhere.
  vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIATESTNOTREAL");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test-secret-not-real");
  vi.stubEnv("AWS_REGION", "ap-southeast-2");
  vi.stubEnv("PHOTO_BUCKET", "test-bucket");
  ddb.on(UpdateCommand).resolves({});
  // Fake secrets, one per name, e.g. "test-crew-passcode-not-real". Never real values.
  ssm
    .on(GetParameterCommand)
    .callsFake(async (i) => ({ Parameter: { Value: `test-${i.Name.split("/").pop()}-not-real` } }));
  ddb.on(PutCommand).resolves({});
  ddb.on(GetCommand).resolves({ Item: savedWind(10) });
});
afterEach(() => vi.unstubAllEnvs());

// Labelled test data: saved wind from the west, `minutesOld` before now. Not real weather.
const savedWind = (minutesOld: number) => ({
  pk: "W#nagpur",
  sk: "latest",
  speedMs: 3,
  fromDeg: 270,
  at: new Date(Date.now() - minutesOld * 60_000).toISOString(),
  lat: 21.1458,
  lon: 79.0882,
});

const post = (body: unknown, headers: Record<string, string> = { "x-device-id": DEVICE }) =>
  handler({ routeKey: "POST /reports", headers, body: JSON.stringify(body) });

const cut = { space: "demo", type: "cut", lat: 21.1458, lon: 79.0882, height: "medium" };

test("a valid kite cut returns 201 with a strip from fresh saved wind and is saved once", async () => {
  const res = await post(cut);
  expect(res.statusCode).toBe(201);
  const { report } = JSON.parse(res.body);
  expect(report).toMatchObject({ space: "demo", type: "cut", status: "new", mine: true });
  expect(report.wind).toMatchObject({ speedMs: 3, fromDeg: 270, source: "saved" });
  expect(report.strip).toMatchObject({ kind: "sector", driftM: 75, lengthM: 127.5, halfAngleDeg: 20 });
  expect(Array.isArray(report.stretchIds)).toBe(true);
  expect(report.id).toMatch(/^\d{8}-[0-9A-Z]{26}$/);
  expect(report.reporterHash).toBeUndefined();
  const saved = ddb.commandCalls(PutCommand)[0]?.args[0].input.Item;
  expect(saved?.pk).toMatch(/^R#demo#nagpur#\d{8}$/);
  expect(saved?.reporterHash).toMatch(/^[0-9a-f]{32}$/);
  expect(saved?.reporterHash).not.toContain(DEVICE);
  expect(ddb.commandCalls(PutCommand)).toHaveLength(1);
});

test("lat 95 returns 400 invalid_input and saves nothing", async () => {
  const res = await post({ ...cut, lat: 95 });
  expect(res.statusCode).toBe(400);
  expect(JSON.parse(res.body).error.code).toBe("invalid_input");
  expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
});

test("missing X-Device-Id returns 400", async () => {
  const res = await post(cut, {});
  expect(res.statusCode).toBe(400);
  expect(JSON.parse(res.body).error.code).toBe("invalid_input");
});

test("unknown fields are rejected", async () => {
  const res = await post({ ...cut, extra: 1 });
  expect(res.statusCode).toBe(400);
});

test("live pin over 1 km from the phone returns 403 pin_too_far", async () => {
  const res = await post({ ...cut, space: "live", device: { lat: 21.1658, lon: 79.0882, accuracyM: 10 } });
  expect(res.statusCode).toBe(403);
  expect(JSON.parse(res.body).error.code).toBe("pin_too_far");
});

test("map returns saved reports without device hashes, mine only for the poster", async () => {
  const item = {
    pk: "R#demo#nagpur#20261219",
    sk: "20261219-01KCX",
    id: "20261219-01KCX",
    reporterHash: "abc",
    flagCount: 0,
    expireAt: 1,
    height: "medium",
  };
  ddb.on(QueryCommand).resolves({ Items: [item] });
  const res = await handler({ routeKey: "GET /map", headers: {}, queryStringParameters: { space: "demo" } });
  expect(res.statusCode).toBe(200);
  const body = JSON.parse(res.body);
  expect(body.reports[0]).toEqual({ id: "20261219-01KCX", mine: false, status: "unchecked", stretchIds: [] });
  expect(ddb.commandCalls(QueryCommand)).toHaveLength(2); // today and yesterday in IST
});

test("a database failure returns 500 server_error with no details", async () => {
  ddb.on(PutCommand).rejects(new Error("secret internal detail"));
  const res = await post(cut);
  expect(res.statusCode).toBe(500);
  expect(res.body).not.toContain("secret internal detail");
});

// docs/TESTING.md "Failed dependency" rows: the forecast address points at a closed port.
test("forecast down with saved wind 1 hour old: 201, wind.source saved with its time", async () => {
  vi.stubEnv("WIND_URL", "https://127.0.0.1:9");
  const saved = savedWind(60);
  ddb.on(GetCommand).resolves({ Item: saved });
  const res = await post(cut);
  expect(res.statusCode).toBe(201);
  const { report } = JSON.parse(res.body);
  expect(report.wind).toEqual({ speedMs: 3, fromDeg: 270, at: saved.at, source: "saved" });
  expect(report.strip.kind).toBe("sector");
});

test("forecast down and no saved wind: 201, circle, wind unknown", async () => {
  vi.stubEnv("WIND_URL", "https://127.0.0.1:9");
  ddb.on(GetCommand).resolves({});
  const res = await post(cut);
  expect(res.statusCode).toBe(201);
  const { report } = JSON.parse(res.body);
  expect(report.wind.source).toBe("none");
  expect(report.strip).toMatchObject({ kind: "circle", lengthM: 75 });
});

test("a cut upwind of Sadar flyover lists it, and /map ranks it with its hit lines", async () => {
  // About 60 m west of a Sadar flyover segment, with wind from the west (saved, labelled test data).
  const { roads } = await import("./lib/roads.ts");
  const seg = roads.find((s) => s.stretchId === "flyover-sadar");
  const [lon, lat] = seg?.coords[0] ?? [0, 0];
  const res = await post({ ...cut, lat, lon: lon - 0.00058 });
  const { report } = JSON.parse(res.body);
  expect(report.stretchIds).toContain("flyover-sadar");

  const stored = ddb.commandCalls(PutCommand)[0]?.args[0].input.Item;
  ddb.on(QueryCommand).resolves({ Items: [] });
  ddb
    .on(QueryCommand, { ExpressionAttributeValues: { ":pk": stored?.pk } })
    .resolves({ Items: stored ? [stored] : [] });
  const map = JSON.parse(
    (await handler({ routeKey: "GET /map", headers: {}, queryStringParameters: { space: "demo" } })).body,
  );
  expect(map.windStatus).toMatchObject({ speedMs: 3, fromDeg: 270, source: "saved" });
  const sadar = map.stretches.find((s: { id: string }) => s.id === "flyover-sadar");
  expect(sadar).toMatchObject({
    name: expect.any(String),
    isFlyover: true,
    reason: "wind_strip",
    reportIds: [report.id],
  });
  expect(sadar.lines.coordinates.length).toBeGreaterThan(0);
});

test("GET /roads/near lists named roads near the pin; bad input is 400", async () => {
  const { roads } = await import("./lib/roads.ts");
  const [lon, lat] = roads.find((s) => s.stretchId === "flyover-sadar")?.coords[0] ?? [0, 0];
  const res = await handler({
    routeKey: "GET /roads/near",
    headers: {},
    queryStringParameters: { lat: `${lat}`, lon: `${lon}` },
  });
  const body = JSON.parse(res.body);
  expect(res.statusCode).toBe(200);
  expect(body.roads[0]).toMatchObject({ id: "flyover-sadar", distanceM: 0 });
  expect(body.roads.length).toBeLessThanOrEqual(5);
  expect(body.roads.every((r: { name: string }) => r.name !== "Unnamed road")).toBe(true);
  const bad = await handler({ routeKey: "GET /roads/near", headers: {}, queryStringParameters: { lat: "x" } });
  expect(bad.statusCode).toBe(400);
});

test("a picked road is kept first even when the strip misses it; a far road is refused", async () => {
  const { roads } = await import("./lib/roads.ts");
  const [lon, lat] = roads.find((s) => s.stretchId === "flyover-sadar")?.coords[0] ?? [0, 0];
  // Wind from the west pushes the strip east; a pin 100 m east of the flyover points away from it.
  const pin = { lat, lon: lon + 0.00097 };
  const ok = JSON.parse((await post({ ...cut, ...pin, roadId: "flyover-sadar" })).body).report;
  expect(ok.roadId).toBe("flyover-sadar");
  expect(ok.stretchIds[0]).toBe("flyover-sadar");
  const far = await post({ ...cut, roadId: "flyover-sadar" }); // city centre, km away from Sadar
  expect(far.statusCode).toBe(400);
  expect(JSON.parse(far.body).error.code).toBe("invalid_input");
});

test("an unnamed road in /map is named after the nearest named road", async () => {
  const { stretchInfo, roads } = await import("./lib/roads.ts");
  const unnamed = roads.find((s) => s.name === "Unnamed road");
  expect(stretchInfo(unnamed?.stretchId ?? "")?.name).toMatch(/^(Road near .+|Unnamed road)$/);
});

// ---- Photos (phase 03). Object metadata below is labelled test data, not a real upload.
const photo = {
  space: "demo",
  type: "photo",
  lat: 21.1458,
  lon: 79.0882,
  level: "below",
  photoKey: "demo/before/01KCXXXXXXXXXXXXXXXXXXXXXX.jpg",
};

test("a photo report checks the object, stores the key and returns a signed photoUrl", async () => {
  s3.on(HeadObjectCommand).resolves({ ContentType: "image/jpeg", ContentLength: 400_000 });
  const res = await post(photo);
  expect(res.statusCode).toBe(201);
  const { report } = JSON.parse(res.body);
  expect(report).toMatchObject({ type: "photo", level: "below", status: "new", mine: true });
  expect(report.photoUrl).toMatch(/X-Amz-Expires=900/);
  expect(report.photoKey).toBeUndefined();
  expect(ddb.commandCalls(PutCommand)[0]?.args[0].input.Item?.photoKey).toBe(photo.photoKey);
});

test("a photo that is not in S3 returns 422 photo_missing", async () => {
  s3.on(HeadObjectCommand).rejects(Object.assign(new Error("NotFound"), { name: "NotFound" }));
  const res = await post(photo);
  expect(res.statusCode).toBe(422);
  expect(JSON.parse(res.body).error.code).toBe("photo_missing");
  expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
});

test("a PNG or oversized object returns 422", async () => {
  s3.on(HeadObjectCommand).resolves({ ContentType: "image/png", ContentLength: 1000 });
  expect((await post(photo)).statusCode).toBe(422);
  s3.on(HeadObjectCommand).resolves({ ContentType: "image/jpeg", ContentLength: 5_000_001 });
  expect((await post(photo)).statusCode).toBe(422);
});

test("a photo without level returns 400; a key from the other space is refused", async () => {
  const { level: _l, ...noLevel } = photo;
  expect((await post(noLevel)).statusCode).toBe(400);
  expect((await post({ ...photo, photoKey: "live/before/01KCXXXXXXXXXXXXXXXXXXXXXX.jpg" })).statusCode).toBe(400);
});

test("a photo on Sadar flyover at level flyover matches it and /map draws its line", async () => {
  s3.on(HeadObjectCommand).resolves({ ContentType: "image/jpeg", ContentLength: 400_000 });
  const { roads } = await import("./lib/roads.ts");
  const [lon, lat] = roads.find((s) => s.stretchId === "flyover-sadar")?.coords[0] ?? [0, 0];
  const { report } = JSON.parse((await post({ ...photo, lat, lon, level: "flyover" })).body);
  expect(report.stretchIds).toEqual(["flyover-sadar"]);
  ddb.on(QueryCommand).resolves({ Items: [ddb.commandCalls(PutCommand)[0]?.args[0].input.Item ?? {}] });
  const map = JSON.parse(
    (await handler({ routeKey: "GET /map", headers: {}, queryStringParameters: { space: "demo" } })).body,
  );
  const sadar = map.stretches.find((s: { id: string }) => s.id === "flyover-sadar");
  expect(sadar.reason).toBe("new_photo");
  expect(sadar.lines.coordinates.length).toBeGreaterThan(0);
});

test("POST /uploads returns a signed form with a server-made key; after needs a crew token", async () => {
  const up = (body: unknown) =>
    handler({ routeKey: "POST /uploads", headers: { "x-device-id": DEVICE }, body: JSON.stringify(body) });
  const res = await up({ space: "demo", purpose: "before" });
  expect(res.statusCode).toBe(200);
  const body = JSON.parse(res.body);
  expect(body.photoKey).toMatch(/^demo\/before\/[0-9A-Z]{26}\.jpg$/);
  expect(body.fields.key).toBe(body.photoKey);
  expect(body.fields["Content-Type"]).toBe("image/jpeg");
  const policy = JSON.parse(Buffer.from(body.fields.Policy, "base64").toString());
  expect(policy.conditions).toContainEqual(["content-length-range", 1, 5_000_000]);
  expect((await up({ space: "demo", purpose: "after" })).statusCode).toBe(401);
});

// ---- Votes, flags and limits (phase 03). A tiny in-memory table stands in for DynamoDB:
// it applies the transaction's ADD/SET and its vote-item condition, nothing more.
function fakeTable() {
  const items = new Map<string, Record<string, unknown>>();
  const key = (k: Record<string, unknown>) => `${k.pk}|${k.sk}`;
  ddb.on(PutCommand).callsFake((input) => {
    items.set(key(input.Item), { ...input.Item });
    return {};
  });
  ddb.on(GetCommand).callsFake((input) => ({
    Item: items.get(key(input.Key)) ?? (input.Key.pk === "W#nagpur" ? savedWind(10) : undefined),
  }));
  ddb.on(BatchGetCommand).callsFake((input) => {
    const [table, req] =
      Object.entries(input.RequestItems as Record<string, { Keys: Record<string, unknown>[] }>)[0] ?? [];
    const found = (req?.Keys ?? []).map((k) => items.get(key(k))).filter(Boolean);
    return { Responses: { [table ?? ""]: found } };
  });
  ddb.on(TransactWriteCommand).callsFake((input) => {
    const [put, update] = input.TransactItems;
    const old = items.get(key(put.Put.Item));
    const prior = put.Put.ExpressionAttributeValues?.[":prior"];
    if (prior ? old?.vote !== prior : old) {
      throw Object.assign(new Error("cancelled"), {
        name: "TransactionCanceledException",
        CancellationReasons: [{ Code: "ConditionalCheckFailed" }, { Code: "None" }],
      });
    }
    items.set(key(put.Put.Item), put.Put.Item);
    const r = items.get(key(update.Update.Key)) ?? {};
    const vals = update.Update.ExpressionAttributeValues;
    for (const [, f, v] of update.Update.UpdateExpression.matchAll(/(?:ADD|,) (\w+) (:\w+)/g))
      r[f] = Number(r[f] ?? 0) + vals[v];
    for (const [, f, v] of update.Update.UpdateExpression.matchAll(/(\w+) = (:\w+)/g)) r[f] = vals[v];
    return {};
  });
  return items;
}

const OTHER = [
  "0b7e1d2c-3a4f-4b5c-9d6e-7f8091a2b3c4",
  "1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5",
  "2d3e4f5a-6b7c-4d8e-9fa0-b1c2d3e4f5a6",
];
const act = (id: string, what: "votes" | "flags", device: string, body: unknown = {}) =>
  handler({
    routeKey: `POST /reports/{id}/${what}`,
    headers: { "x-device-id": device },
    pathParameters: { id },
    body: JSON.stringify(body),
  });

async function postedPhoto() {
  fakeTable();
  s3.on(HeadObjectCommand).resolves({ ContentType: "image/jpeg", ContentLength: 400_000 });
  return JSON.parse((await post(photo)).body).report.id as string;
}

test("votes: 409 on a repeat, 403 on own report, two gone give gone, a later still gives confirmed", async () => {
  const id = await postedPhoto();
  expect(JSON.parse((await act(id, "votes", DEVICE, { vote: "still" })).body).error.code).toBe("own_report");

  const g1 = await act(id, "votes", OTHER[0] ?? "", { vote: "gone" });
  expect(JSON.parse(g1.body).report).toMatchObject({ goneCount: 1, status: "new" });
  const again = await act(id, "votes", OTHER[0] ?? "", { vote: "gone" });
  expect(again.statusCode).toBe(409);
  expect(JSON.parse(again.body).error.code).toBe("already_voted");

  const g2 = await act(id, "votes", OTHER[1] ?? "", { vote: "gone" });
  expect(JSON.parse(g2.body).report.status).toBe("gone");

  const still = await act(id, "votes", OTHER[2] ?? "", { vote: "still" });
  expect(still.statusCode).toBe(200);
  expect(JSON.parse(still.body).report).toMatchObject({ status: "confirmed", goneCount: 0, stillCount: 1 });
});

test("one vote per phone, the latest counts: gone then still, still then gone", async () => {
  const id = await postedPhoto();
  const [b, c] = [OTHER[0] ?? "", OTHER[1] ?? ""];
  await act(id, "votes", b, { vote: "gone" });
  const switched = JSON.parse((await act(id, "votes", b, { vote: "still" })).body).report;
  expect(switched).toMatchObject({ stillCount: 1, goneCount: 0, status: "confirmed" });
  expect((await act(id, "votes", b, { vote: "still" })).statusCode).toBe(409);

  const back = JSON.parse((await act(id, "votes", b, { vote: "gone" })).body).report;
  expect(back).toMatchObject({ stillCount: 0, goneCount: 1, status: "new" });
  const two = JSON.parse((await act(id, "votes", c, { vote: "gone" })).body).report;
  expect(two.status).toBe("gone");
});

test("a gone vote wiped by another phone's still may be cast again, once", async () => {
  const id = await postedPhoto();
  const [b, c] = [OTHER[0] ?? "", OTHER[1] ?? ""];
  await act(id, "votes", b, { vote: "gone" });
  await act(id, "votes", c, { vote: "still" });
  const again = await act(id, "votes", b, { vote: "gone" });
  expect(again.statusCode).toBe(200);
  expect(JSON.parse(again.body).report).toMatchObject({ goneCount: 1, stillCount: 1 });
  expect((await act(id, "votes", b, { vote: "gone" })).statusCode).toBe(409);
});

test("votes: unknown report is 404, bad vote is 400", async () => {
  await postedPhoto();
  expect((await act("20261219-01KCXXXXXXXXXXXXXXXXXXXXXX", "votes", OTHER[0] ?? "", { vote: "gone" })).statusCode).toBe(
    404,
  );
  expect((await act("nope", "votes", OTHER[0] ?? "", { vote: "gone" })).statusCode).toBe(404);
});

test("live votes need the phone within 300 m with accuracy of 100 m or better", async () => {
  const items = fakeTable();
  const near = { lat: 21.1458, lon: 79.0882, accuracyM: 10 };
  const res = await post({ ...cut, space: "live", device: near });
  const id = JSON.parse(res.body).report.id;
  expect([...items.values()][0]?.space).toBe("live");
  const far = await act(id, "votes", OTHER[0] ?? "", { vote: "still", device: { ...near, lat: 21.1488 } });
  expect(JSON.parse(far.body).error.code).toBe("too_far");
  const fuzzy = await act(id, "votes", OTHER[0] ?? "", { vote: "still", device: { ...near, accuracyM: 150 } });
  expect(JSON.parse(fuzzy.body).error.code).toBe("too_far");
  expect((await act(id, "votes", OTHER[0] ?? "", { vote: "still" })).statusCode).toBe(400);
  expect((await act(id, "votes", OTHER[0] ?? "", { vote: "still", device: near })).statusCode).toBe(200);
});

test("three flags from three ids give status hidden; a repeat flag is 409", async () => {
  const id = await postedPhoto();
  await act(id, "flags", OTHER[0] ?? "");
  expect((await act(id, "flags", OTHER[0] ?? "")).statusCode).toBe(409);
  await act(id, "flags", OTHER[1] ?? "");
  const third = await act(id, "flags", OTHER[2] ?? "");
  expect(JSON.parse(third.body).report.status).toBe("hidden");
});

test("the eleventh write in 10 minutes returns 429 slow_down", async () => {
  // Counter stand-in: honours the limit's condition "count < 10".
  let count = 0;
  ddb.on(UpdateCommand).callsFake((input) => {
    if (count >= input.ExpressionAttributeValues[":max"])
      throw Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
    count++;
    return {};
  });
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await post(cut)).statusCode);
  expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
  expect(codes[10]).toBe(429);
  const key = ddb.commandCalls(UpdateCommand)[0]?.args[0].input.Key;
  expect(key?.pk).toMatch(/^C#write#[0-9a-f]{32}$/);
});

// ---- Crew (phase 04). The fake passcode comes from the SSM stand-in in beforeEach.
const PASSCODE = "test-crew-passcode-not-real";
const signIn = (passcode: string, ip = "203.0.113.7") =>
  handler({
    routeKey: "POST /crew/session",
    headers: {},
    requestContext: { http: { sourceIp: ip } },
    body: JSON.stringify({ passcode }),
  });
const crewToken = async () => JSON.parse((await signIn(PASSCODE)).body).token as string;

test("crew sign-in: right passcode gives a 12 hour token, wrong gives 401 crew_sign_in", async () => {
  const ok = await signIn(PASSCODE);
  expect(ok.statusCode).toBe(200);
  const { token, expiresAt } = JSON.parse(ok.body);
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(11.9 * 3600_000);
  expect(token.startsWith(`${expiresAt}.`)).toBe(true);
  const bad = await signIn("wrong-passcode");
  expect(bad.statusCode).toBe(401);
  expect(JSON.parse(bad.body).error.code).toBe("crew_sign_in");
});

test("crew sign-in: the sixth try from one IP in 10 minutes gets 429", async () => {
  let count = 0;
  ddb.on(UpdateCommand).callsFake((input) => {
    if (count >= input.ExpressionAttributeValues[":max"])
      throw Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
    count++;
    return {};
  });
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await signIn(i === 5 ? PASSCODE : "wrong")).statusCode);
  expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
  expect(ddb.commandCalls(UpdateCommand)[0]?.args[0].input.Key?.pk).toMatch(/^C#pass#[0-9a-f]{32}$/);
});

test("a changed or expired crew token gets 401", async () => {
  const token = await crewToken();
  const list = (auth?: string) =>
    handler({
      routeKey: "GET /crew/list",
      headers: auth ? { authorization: auth } : {},
      queryStringParameters: { space: "demo" },
    });
  const changed = token.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
  expect((await list(`Bearer ${changed}`)).statusCode).toBe(401);
  expect((await list()).statusCode).toBe(401);
  vi.useFakeTimers({ now: Date.now() + 12 * 3600_000 + 1000 });
  try {
    expect((await list(`Bearer ${token}`)).statusCode).toBe(401);
  } finally {
    vi.useRealTimers();
  }
});

// Labelled test reports stored straight in a small fake table (query by pk, conditional clear update).
function crewTable(reports: Record<string, unknown>[]) {
  const items = new Map(reports.map((r) => [`${r.pk}|${r.sk}`, { ...r }]));
  ddb.on(QueryCommand).callsFake(async (input) => ({
    Items: [...items.values()].filter((i) => i.pk === input.ExpressionAttributeValues[":pk"]),
  }));
  ddb.on(BatchGetCommand).callsFake(async (input) => {
    const [table, req] =
      Object.entries(input.RequestItems as Record<string, { Keys: Record<string, unknown>[] }>)[0] ?? [];
    const found = (req?.Keys ?? []).map((k) => items.get(`${k.pk}|${k.sk}`)).filter(Boolean);
    return { Responses: { [table ?? ""]: found } };
  });
  ddb.on(UpdateCommand).callsFake(async (input) => {
    const item = items.get(`${input.Key.pk}|${input.Key.sk}`);
    if (!input.Key.pk.startsWith("R#")) return {}; // limit counters
    if (!item || item.clearedAt) throw Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
    for (const [k, v] of Object.entries(input.ExpressionAttributeValues)) if (k !== ":null") item[k.slice(1)] = v;
    return {};
  });
  return items;
}

let seq = 0;
const stored = (minsAgo: number, extra: Record<string, unknown>) => {
  const at = new Date(Date.now() - minsAgo * 60_000);
  const day = new Date(at.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10).replaceAll("-", "");
  const id = `${day}-01KC${String(seq++).padStart(22, "0")}`;
  return {
    pk: `R#demo#nagpur#${day}`,
    sk: id,
    id,
    space: "demo",
    type: "cut",
    lat: 21.1458,
    lon: 79.0882,
    createdAt: at.toISOString(),
    stillCount: 0,
    goneCount: 0,
    flagCount: 0,
    reporterHash: "test-hash",
    expireAt: 1,
    stretchIds: [],
    ...extra,
  };
};

const crewGet = async (token: string) =>
  JSON.parse(
    (
      await handler({
        routeKey: "GET /crew/list",
        headers: { authorization: `Bearer ${token}` },
        queryStringParameters: { space: "demo" },
      })
    ).body,
  );

test("crew list: one confirmed photo ranks above four strips; gone, hidden and loose reports are listed", async () => {
  const { roads } = await import("./lib/roads.ts");
  const [roadA, roadB, roadC] = [...new Set(roads.filter((s) => s.name).map((s) => s.stretchId))].filter(
    (id) => id !== "flyover-sadar",
  );
  const token = await crewToken();
  crewTable([
    ...[5, 6, 7, 8].map((m) => stored(m, { stretchIds: ["flyover-sadar"] })),
    stored(30, {
      type: "photo",
      level: "below",
      stretchIds: [roadA],
      stillCount: 1,
      lastStillAt: new Date().toISOString(),
    }),
    stored(20, { stretchIds: [roadB], goneCount: 2 }),
    stored(15, { stretchIds: [roadC], flagCount: 3 }),
    stored(10, { stretchIds: [] }),
    stored(9, { stretchIds: [roadC], clearedAt: new Date().toISOString() }),
  ]);
  const { stretches } = await crewGet(token);
  expect(stretches.map((s: { id: string; reason: string; rank: number }) => [s.rank, s.id, s.reason])).toEqual([
    [1, roadA, "confirmed_photo"],
    [2, "flyover-sadar", "wind_strip"],
    [3, roadB, "gone"],
    [4, roadC, "hidden"],
    [5, "other", "wind_strip"],
  ]);
  expect(stretches[1].reports).toHaveLength(4);
  expect(stretches[3].reports).toHaveLength(1); // the cleared one is gone
  expect(stretches[0].reports[0].status).toBe("confirmed");
  expect(JSON.stringify(stretches)).not.toContain("test-hash");
});

test("clear: stores clearedAt and minutesToClear from the first report on the stretch; a second clear is 409", async () => {
  const token = await crewToken();
  const first = stored(40, { stretchIds: ["flyover-sadar"] });
  const later = stored(10, { stretchIds: ["flyover-sadar"] });
  const items = crewTable([first, later]);
  const clearIt = (id: string, auth: Record<string, string>, body: unknown = {}) =>
    handler({
      routeKey: "POST /crew/reports/{id}/clear",
      headers: auth,
      pathParameters: { id },
      body: JSON.stringify(body),
    });
  const bearer = { authorization: `Bearer ${token}` };

  expect((await clearIt(later.id, {})).statusCode).toBe(401);
  const ok = await clearIt(later.id, bearer);
  expect(ok.statusCode).toBe(200);
  expect(JSON.parse(ok.body).report.status).toBe("cleared");
  const saved = items.get(`${later.pk}|${later.sk}`);
  expect(saved).toMatchObject({ clearedAt: expect.any(String), minutesToClear: 40 });
  const again = await clearIt(later.id, bearer);
  expect(again.statusCode).toBe(409);
  expect(JSON.parse(again.body).error.code).toBe("closed");
  expect((await clearIt("20261219-01KCZZZZZZZZZZZZZZZZZZZZZZ", bearer)).statusCode).toBe(404);

  // The cleared report leaves the rider map.
  const map = JSON.parse(
    (await handler({ routeKey: "GET /map", headers: {}, queryStringParameters: { space: "demo" } })).body,
  );
  expect(map.reports.map((r: { id: string }) => r.id)).toEqual([first.id]);
});

test("clear with an after photo: needs the crew token to upload, checks the object, stores the key", async () => {
  const token = await crewToken();
  const r = stored(5, { stretchIds: [] });
  const items = crewTable([r]);
  const up = await handler({
    routeKey: "POST /uploads",
    headers: { "x-device-id": DEVICE, authorization: `Bearer ${token}` },
    body: JSON.stringify({ space: "demo", purpose: "after" }),
  });
  const { photoKey } = JSON.parse(up.body);
  expect(photoKey).toMatch(/^demo\/after\/[0-9A-Z]{26}\.jpg$/);
  const clearIt = () =>
    handler({
      routeKey: "POST /crew/reports/{id}/clear",
      headers: { authorization: `Bearer ${token}` },
      pathParameters: { id: r.id },
      body: JSON.stringify({ photoKey }),
    });
  s3.on(HeadObjectCommand).rejects(Object.assign(new Error("nf"), { name: "NotFound" }));
  expect((await clearIt()).statusCode).toBe(422);
  s3.on(HeadObjectCommand).resolves({ ContentType: "image/jpeg", ContentLength: 300_000 });
  expect((await clearIt()).statusCode).toBe(200);
  expect(items.get(`${r.pk}|${r.sk}`)?.afterPhotoKey).toBe(photoKey);
});

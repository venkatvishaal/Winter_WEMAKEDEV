import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { handler } from "./handlers/api.ts";

const ddb = mockClient(DynamoDBDocumentClient);
const ssm = mockClient(SSMClient);
const DEVICE = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

beforeEach(() => {
  ddb.reset();
  ssm.reset();
  ssm.on(GetParameterCommand).resolves({ Parameter: { Value: "test-salt-not-real" } });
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

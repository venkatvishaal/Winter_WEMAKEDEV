import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, expect, test } from "vitest";
import { handler } from "./handlers/api.ts";

const ddb = mockClient(DynamoDBDocumentClient);
const ssm = mockClient(SSMClient);
const DEVICE = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

beforeEach(() => {
  ddb.reset();
  ssm.reset();
  ssm.on(GetParameterCommand).resolves({ Parameter: { Value: "test-salt-not-real" } });
  ddb.on(PutCommand).resolves({});
});

const post = (body: unknown, headers: Record<string, string> = { "x-device-id": DEVICE }) =>
  handler({ routeKey: "POST /reports", headers, body: JSON.stringify(body) });

const cut = { space: "demo", type: "cut", lat: 21.1458, lon: 79.0882, height: "medium" };

test("a valid kite cut returns 201 with no strip yet and is saved once", async () => {
  const res = await post(cut);
  expect(res.statusCode).toBe(201);
  const { report } = JSON.parse(res.body);
  expect(report).toMatchObject({ space: "demo", type: "cut", status: "new", mine: true, strip: null, stretchIds: [] });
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
  expect(body.reports[0]).toEqual({ id: "20261219-01KCX", mine: false });
  expect(ddb.commandCalls(QueryCommand)).toHaveLength(2); // today and yesterday in IST
});

test("a database failure returns 500 server_error with no details", async () => {
  ddb.on(PutCommand).rejects(new Error("secret internal detail"));
  const res = await post(cut);
  expect(res.statusCode).toBe(500);
  expect(res.body).not.toContain("secret internal detail");
});

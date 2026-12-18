import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { handler } from "./handlers/wind.ts";

const ddb = mockClient(DynamoDBDocumentClient);

beforeEach(() => {
  ddb.reset();
  ddb.on(PutCommand).resolves({});
});
afterEach(() => vi.unstubAllGlobals());

// Labelled mock: a canned Open-Meteo reply, not real weather.
const openMeteo = (current: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ current }), { status: 200 })),
  );

test("saves Nagpur wind as W#nagpur latest", async () => {
  openMeteo({ time: "2026-12-19T05:15", wind_speed_10m: 3.1, wind_direction_10m: 270 });
  await handler();
  expect(ddb.commandCalls(PutCommand)[0]?.args[0].input.Item).toEqual({
    pk: "W#nagpur",
    sk: "latest",
    speedMs: 3.1,
    fromDeg: 270,
    at: "2026-12-19T05:15:00.000Z",
    lat: 21.1458,
    lon: 79.0882,
  });
});

test("a malformed reply saves nothing", async () => {
  openMeteo({ time: "2026-12-19T05:15" });
  await expect(handler()).rejects.toThrow();
  expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
});

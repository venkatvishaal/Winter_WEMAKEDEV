// Checks the live API in the demo space: health, post, read back, bad input. Deletes what it made.
// Reads VITE_API_URL from the environment or web/.env.local. Deleting uses your local AWS credentials.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { computeStrip, HEIGHT_M, type RoadSegment } from "@manja/core";
import roads from "../data/roads.json" with { type: "json" };

if (existsSync("web/.env.local")) process.loadEnvFile("web/.env.local");
const BASE = process.env.VITE_API_URL;
if (!BASE) throw new Error("Set VITE_API_URL");
const region = process.env.AWS_REGION ?? "ap-southeast-2";
const headers = { "content-type": "application/json", "x-device-id": randomUUID() };

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed++;
}

const health = await fetch(`${BASE}/health`);
const h = await health.json();
check("GET /health", health.status === 200 && h.ok === true, `version ${h.version}`);

const cut = { space: "demo", type: "cut", lat: 21.1458, lon: 79.0882 };
const post = await fetch(`${BASE}/reports`, { method: "POST", headers, body: JSON.stringify(cut) });
const { report } = await post.json();
check("POST /reports kite cut", post.status === 201 && typeof report?.id === "string", `status ${post.status}`);

if (report?.id) {
  const map = await (await fetch(`${BASE}/map?space=demo`, { headers })).json();
  const found = map.reports?.find((r: { id: string }) => r.id === report.id);
  check("GET /map shows the new cut", found?.mine === true && !("reporterHash" in found));
}

// Pin upwind of Sadar flyover, worked out from the wind the API will use right now.
const made: string[] = report?.id ? [report.id] : [];
{
  const status = (await (await fetch(`${BASE}/map?space=demo`, { headers })).json()).windStatus;
  const fresh = status && Date.now() - Date.parse(status.at) < 30 * 60_000;
  const seg = (roads as RoadSegment[]).find((r) => r.stretchId === "flyover-sadar");
  const [a, b] = seg?.coords ?? [];
  const mid = { lon: ((a?.[0] ?? 0) + (b?.[0] ?? 0)) / 2, lat: ((a?.[1] ?? 0) + (b?.[1] ?? 0)) / 2 };
  const wind = fresh ? status : await liveWind(mid.lat, mid.lon);
  const strip = computeStrip({ ...mid, windSpeedMs: wind.speedMs, windFromDeg: wind.fromDeg, heightM: HEIGHT_M.high });
  // Halfway along the strip, back towards where the wind comes from. In calm air the circle covers 30 m any way.
  const d = strip.kind === "circle" ? 30 : strip.lengthM / 2;
  const r = (x: number) => (x * Math.PI) / 180;
  const pin = {
    lat: mid.lat + ((d * Math.cos(r(wind.fromDeg))) / 6371008.8) * (180 / Math.PI),
    lon: mid.lon + ((d * Math.sin(r(wind.fromDeg))) / (6371008.8 * Math.cos(r(mid.lat)))) * (180 / Math.PI),
  };
  const res = await fetch(`${BASE}/reports`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...cut, ...pin, height: "high" }),
  });
  const up = (await res.json()).report;
  if (up?.id) made.push(up.id);
  check(
    "Cut upwind of Sadar flyover lists flyover-sadar",
    res.status === 201 && up?.stretchIds?.includes("flyover-sadar"),
    `wind ${wind.speedMs} m/s from ${wind.fromDeg}, ${fresh ? "saved" : "live"} at ${wind.at}; pin ${d.toFixed(0)} m upwind; got ${up?.wind?.source} ${JSON.stringify(up?.stretchIds)}`,
  );
}

{
  const seg = (roads as RoadSegment[]).find((r) => r.stretchId === "flyover-sadar");
  const [lon, lat] = seg?.coords[0] ?? [0, 0];
  const near = await fetch(`${BASE}/roads/near?lat=${lat}&lon=${lon}`);
  const ids = ((await near.json()).roads ?? []).map((r: { id: string }) => r.id);
  check(
    "GET /roads/near at Sadar flyover lists it",
    near.status === 200 && ids.includes("flyover-sadar"),
    ids.join(", "),
  );
  const res = await fetch(`${BASE}/reports`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...cut, lat, lon, roadId: "flyover-sadar" }),
  });
  const r = (await res.json()).report;
  if (r?.id) made.push(r.id);
  check("POST /reports with picked road keeps it first", res.status === 201 && r?.stretchIds?.[0] === "flyover-sadar");
}

const bad = await fetch(`${BASE}/reports`, { method: "POST", headers, body: JSON.stringify({ ...cut, lat: 95 }) });
check("POST /reports lat 95", bad.status === 400 && (await bad.json()).error?.code === "invalid_input");

for (const id of made) {
  const key = JSON.stringify({ pk: { S: `R#demo#nagpur#${id.slice(0, 8)}` }, sk: { S: id } });
  try {
    execFileSync("aws", ["dynamodb", "delete-item", "--table-name", "ManjaWatch", "--key", key, "--region", region]);
    check("Delete own test item", true);
  } catch {
    check("Delete own test item", false);
  }
}

process.exit(failed ? 1 : 0);

async function liveWind(lat: number, lon: number) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT`;
  const c = (await (await fetch(url)).json()).current;
  return { speedMs: c.wind_speed_10m as number, fromDeg: c.wind_direction_10m as number, at: `${c.time}Z` };
}

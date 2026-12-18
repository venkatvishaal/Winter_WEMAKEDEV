// Posts the two demo posts through the real API, in the demo space only:
// one photo on Dighori flyover and one kite cut just upwind of Sakkardara flyover.
// Usage: npm run seed:demo -- --photo path/to/thread.jpg   (a JPEG with no location data, up to 5 MB)
// Invents no users, numbers or votes. Reads VITE_API_URL from the environment or web/.env.local.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { computeStrip, HEIGHT_M, type RoadSegment } from "@manja/core";
import roads from "../data/roads.json" with { type: "json" };

const { values } = parseArgs({ options: { photo: { type: "string", default: "data/demo-photo.jpg" } } });
if (!existsSync(values.photo)) throw new Error(`No photo at ${values.photo}. Pass --photo path/to/thread.jpg`);
if (existsSync("web/.env.local")) process.loadEnvFile("web/.env.local");
const BASE = process.env.VITE_API_URL;
if (!BASE) throw new Error("Set VITE_API_URL");
const headers = { "content-type": "application/json", "x-device-id": randomUUID() };
const SPACE = "demo";

const middle = (stretchId: string) => {
  const seg = (roads as RoadSegment[]).find((r) => r.stretchId === stretchId);
  if (!seg) throw new Error(`${stretchId} is not in roads.json`);
  const [a, b] = [seg.coords[0], seg.coords.at(-1)] as [[number, number], [number, number]];
  return { lon: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2 };
};

async function post(path: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(`POST ${path} replied ${res.status} ${JSON.stringify(json)}`);
  return json;
}

// 1. Photo on Dighori flyover.
const { url, fields, photoKey } = await post("/uploads", { space: SPACE, purpose: "before" });
const form = new FormData();
for (const [k, v] of Object.entries(fields as Record<string, string>)) form.append(k, v);
form.append("file", new Blob([readFileSync(values.photo)], { type: "image/jpeg" }));
const s3 = await fetch(url, { method: "POST", body: form });
if (!s3.ok) throw new Error(`S3 upload replied ${s3.status}`);
const photo = (
  await post("/reports", { space: SPACE, type: "photo", ...middle("flyover-dighori"), level: "flyover", photoKey })
).report;
console.log(`photo ${photo.id} on ${photo.stretchIds?.join(", ") || "no stretch"}`);

// 2. Kite cut upwind of Sakkardara flyover, from the wind the API holds now, so the strip crosses it.
const mid = middle("flyover-sakkardara");
const wind = (await (await fetch(`${BASE}/map?space=${SPACE}`, { headers })).json()).windStatus;
if (!wind || typeof wind.speedMs !== "number") throw new Error("The API has no saved wind; try again in 15 minutes");
const strip = computeStrip({ ...mid, windSpeedMs: wind.speedMs, windFromDeg: wind.fromDeg, heightM: HEIGHT_M.medium });
const d = strip.kind === "circle" ? 0 : strip.lengthM / 2;
const r = (x: number) => (x * Math.PI) / 180;
const pin = {
  lat: mid.lat + ((d * Math.cos(r(wind.fromDeg))) / 6371008.8) * (180 / Math.PI),
  lon: mid.lon + ((d * Math.sin(r(wind.fromDeg))) / (6371008.8 * Math.cos(r(mid.lat)))) * (180 / Math.PI),
};
const cut = (await post("/reports", { space: SPACE, type: "cut", ...pin, height: "medium" })).report;
console.log(
  `cut ${cut.id} ${d.toFixed(0)} m upwind of Sakkardara, wind ${wind.speedMs} m/s from ${wind.fromDeg}; strip hits ${cut.stretchIds?.join(", ")}`,
);
if (!cut.stretchIds?.includes("flyover-sakkardara")) {
  console.log("Warning: the strip missed Sakkardara flyover");
  process.exit(1);
}

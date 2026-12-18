// Checks the live API in the demo space: health, post, read back, bad input, photo, votes, flags. Deletes what it made.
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

// Photo, votes and flags (phase 03). The photo is filler bytes with a JPEG header: labelled test data, not a picture.
const photoKeys: string[] = [];
{
  const form = await fetch(`${BASE}/uploads`, {
    method: "POST",
    headers,
    body: JSON.stringify({ space: "demo", purpose: "before" }),
  });
  const { url, fields, photoKey } = await form.json();
  check("POST /uploads signed form", form.status === 200 && /^demo\/before\/.+\.jpg$/.test(photoKey ?? ""));
  const body = new FormData();
  for (const [k, v] of Object.entries(fields ?? {})) body.append(k, v as string);
  const bytes = new Uint8Array(50_000);
  bytes.set([0xff, 0xd8, 0xff]);
  body.append("file", new Blob([bytes], { type: "image/jpeg" }));
  const s3 = await fetch(url, { method: "POST", body });
  check("S3 accepts the signed upload", s3.status === 204, `status ${s3.status}`);
  if (s3.ok) photoKeys.push(photoKey);

  const res = await fetch(`${BASE}/reports`, {
    method: "POST",
    headers,
    body: JSON.stringify({ space: "demo", type: "photo", lat: 21.1458, lon: 79.0882, level: "below", photoKey }),
  });
  const photo = (await res.json()).report;
  if (photo?.id) made.push(photo.id);
  check("POST /reports photo", res.status === 201 && photo?.status === "new", `status ${res.status}`);
  const img = photo?.photoUrl ? await fetch(photo.photoUrl) : undefined;
  check("Signed photoUrl opens the photo", img?.status === 200, `status ${img?.status}`);
  const plain = await fetch(`${url}${photoKey}`);
  check("Plain object address is refused", plain.status === 403, `status ${plain.status}`);

  const noPhoto = await fetch(`${BASE}/reports`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      space: "demo",
      type: "photo",
      lat: 21.1458,
      lon: 79.0882,
      level: "below",
      photoKey: "demo/before/01KCXXXXXXXXXXXXXXXXXXXXXX.jpg",
    }),
  });
  check("Photo report without an upload is 422", noPhoto.status === 422);

  const second = { ...headers, "x-device-id": randomUUID() };
  const vote = (h: Record<string, string>, v: string) =>
    fetch(`${BASE}/reports/${photo?.id}/votes`, { method: "POST", headers: h, body: JSON.stringify({ vote: v }) });
  const still = await vote(second, "still");
  check(
    "Second phone votes still: confirmed",
    still.status === 200 && (await still.json()).report?.status === "confirmed",
  );
  check("Same vote again is 409", (await vote(second, "still")).status === 409);
  const switched = await vote(second, "gone");
  const sw = (await switched.json()).report;
  check(
    "Same phone switches to gone: latest counts",
    switched.status === 200 && sw?.stillCount === 0 && sw?.goneCount === 1,
  );
  check("Vote on own report is 403", (await vote(headers, "gone")).status === 403);
  const flag = await fetch(`${BASE}/reports/${photo?.id}/flags`, {
    method: "POST",
    headers: { ...headers, "x-device-id": randomUUID() },
    body: "{}",
  });
  check("Flag from a third phone", flag.status === 200);
}

// Crew: the passcode comes from CREW_PASSCODE and is never printed. One sign-in try per run (limit is 5 in 10 minutes).
{
  const noToken = await fetch(`${BASE}/crew/list?space=demo`);
  check("GET /crew/list without a token is 401", noToken.status === 401);
  const passcode = process.env.CREW_PASSCODE;
  if (!passcode) check("Crew sign-in", false, "set CREW_PASSCODE to run the crew checks");
  else {
    const signIn = await fetch(`${BASE}/crew/session`, {
      method: "POST",
      headers,
      body: JSON.stringify({ passcode }),
    });
    const { token } = await signIn.json();
    check("POST /crew/session", signIn.status === 200 && typeof token === "string", `status ${signIn.status}`);
    const crew = { ...headers, authorization: `Bearer ${token}` };
    const list = await (await fetch(`${BASE}/crew/list?space=demo`, { headers: crew })).json();
    const row = list.stretches?.find((s: { reports: { id: string }[] }) => s.reports.some((r) => r.id === report?.id));
    check(
      "GET /crew/list ranks the new cut",
      typeof row?.rank === "number",
      `rank ${row?.rank} of ${list.stretches?.length}`,
    );
    const clear = () =>
      fetch(`${BASE}/crew/reports/${report?.id}/clear`, { method: "POST", headers: crew, body: "{}" });
    const first = await clear();
    const cleared = (await first.json()).report;
    check(
      "POST clear",
      first.status === 200 && cleared?.status === "cleared",
      `minutesToClear ${cleared?.minutesToClear}`,
    );
    check("Second clear is 409 closed", (await clear()).status === 409);
    const map = await (await fetch(`${BASE}/map?space=demo`, { headers })).json();
    check("Cleared cut is off the rider map", !map.reports?.some((r: { id: string }) => r.id === report?.id));
  }
}

const ddb = (...args: string[]) => execFileSync("aws", ["dynamodb", ...args, "--region", region]).toString();
for (const id of made) {
  try {
    const key = JSON.stringify({ pk: { S: `R#demo#nagpur#${id.slice(0, 8)}` }, sk: { S: id } });
    ddb("delete-item", "--table-name", "ManjaWatch", "--key", key);
    // Votes and flags for this report.
    const votes = JSON.parse(
      ddb(
        "query",
        "--table-name",
        "ManjaWatch",
        "--key-condition-expression",
        "pk = :p",
        "--expression-attribute-values",
        JSON.stringify({ ":p": { S: `V#${id}` } }),
        "--projection-expression",
        "pk, sk",
      ),
    ).Items as { pk: { S: string }; sk: { S: string } }[];
    for (const v of votes) ddb("delete-item", "--table-name", "ManjaWatch", "--key", JSON.stringify(v));
    check("Delete own test item", true, votes.length ? `and ${votes.length} votes or flags` : "");
  } catch {
    check("Delete own test item", false);
  }
}
const bucket = process.env.PHOTO_BUCKET ?? "manja-watch-photobucket-s74yvr0rneiz";
for (const key of photoKeys) {
  try {
    execFileSync("aws", ["s3", "rm", `s3://${bucket}/${key}`, "--region", region, "--only-show-errors"]);
    check("Delete own test photo", true);
  } catch {
    check("Delete own test photo", false);
  }
}

process.exit(failed ? 1 : 0);

async function liveWind(lat: number, lon: number) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT`;
  const c = (await (await fetch(url)).json()).current;
  return { speedMs: c.wind_speed_10m as number, fromDeg: c.wind_direction_10m as number, at: `${c.time}Z` };
}

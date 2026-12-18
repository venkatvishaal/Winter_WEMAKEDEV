import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { distanceM, type Wind } from "@manja/core";
import { db, tableName } from "./db.ts";

// docs/ARCHITECTURE.md "Saved wind" and "When something fails".
export const NAGPUR = { lat: 21.1458, lon: 79.0882 };
export const WIND_KEY = { pk: "W#nagpur", sk: "latest" };
const FRESH_MS = 30 * 60_000;
const FALLBACK_MS = 3 * 3600_000;
const SAVED_RADIUS_M = 10_000;
const LIVE_TIMEOUT_MS = 2000;

export interface SavedWind {
  speedMs: number;
  fromDeg: number;
  at: string;
  lat: number;
  lon: number;
}

/** Forecast wind at a point from Open-Meteo (`WIND_URL`), with a 2 second limit. Throws on any failure. */
export async function fetchWind(lat: number, lon: number): Promise<SavedWind> {
  const base = process.env.WIND_URL ?? "https://api.open-meteo.com/v1/forecast";
  const url = `${base}?latitude=${lat}&longitude=${lon}&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT`;
  const res = await fetch(url, { signal: AbortSignal.timeout(LIVE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`wind ${res.status}`);
  const body = (await res.json()) as {
    current?: { time?: string; wind_speed_10m?: number; wind_direction_10m?: number };
  };
  const { time, wind_speed_10m: speedMs, wind_direction_10m: fromDeg } = body.current ?? {};
  const at = new Date(`${time}Z`); // Open-Meteo gives GMT without a zone suffix
  if (typeof speedMs !== "number" || typeof fromDeg !== "number" || Number.isNaN(at.getTime()))
    throw new Error("wind reply malformed");
  if (speedMs < 0 || speedMs > 60 || fromDeg < 0 || fromDeg > 360) throw new Error("wind out of range");
  return { speedMs, fromDeg: fromDeg % 360, at: at.toISOString(), lat, lon };
}

export async function readSavedWind(): Promise<SavedWind | undefined> {
  const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: WIND_KEY }));
  return Item as SavedWind | undefined;
}

const toWind = (w: SavedWind, source: Wind["source"]): Wind => ({
  speedMs: w.speedMs,
  fromDeg: w.fromDeg,
  at: w.at,
  source,
});

/** Saved wind if fresh and near; else live; else saved up to 3 hours old; else unknown. */
export async function chooseWind(lat: number, lon: number, now: Date): Promise<Wind> {
  const saved = await readSavedWind();
  const usable = (maxAge: number) =>
    saved && now.getTime() - Date.parse(saved.at) < maxAge && distanceM({ lat, lon }, saved) <= SAVED_RADIUS_M;
  if (saved && usable(FRESH_MS)) return toWind(saved, "saved");
  try {
    return toWind(await fetchWind(lat, lon), "live");
  } catch (e) {
    console.error(JSON.stringify({ wind: "live failed", error: (e as Error).name }));
  }
  if (saved && usable(FALLBACK_MS)) return toWind(saved, "saved");
  return { speedMs: 0, fromDeg: 0, at: now.toISOString(), source: "none" };
}

/** What /map shows in the header: saved wind up to 3 hours old, else null. */
export async function windStatus(now: Date): Promise<Wind | null> {
  const saved = await readSavedWind();
  if (!saved || now.getTime() - Date.parse(saved.at) >= FALLBACK_MS) return null;
  return toWind(saved, "saved");
}

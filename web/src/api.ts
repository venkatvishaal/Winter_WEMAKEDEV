import type { Height, NearRoad, Report, Space, Stretch, Wind } from "@manja/core";

const BASE = import.meta.env.VITE_API_URL as string;

export interface MapReply {
  serverTime: string;
  windStatus: Wind | null;
  reports: Report[];
  stretches: MapStretch[];
}

/** A stretch on /map, with the road segments a strip touched (GeoJSON [lon, lat]). */
export interface MapStretch extends Stretch {
  firstReportAt: string;
  lines: { type: "MultiLineString"; coordinates: [number, number][][] };
}

/** A random id kept in this browser. The server only stores a salted hash of it. */
export function deviceId(): string {
  let id = localStorage.getItem("manja-device");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("manja-device", id);
  }
  return id;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "content-type": "application/json", "x-device-id": deviceId() },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
  return body as T;
}

export const getMap = (space: Space) => call<MapReply>(`/map?space=${space}`);

export interface CutInput {
  space: Space;
  lat: number;
  lon: number;
  height: Height;
  /** Stretch id the rider picked from getRoadsNear, if any. */
  roadId?: string;
  device?: { lat: number; lon: number; accuracyM: number };
}

/** Phone location, or undefined when location is off. */
export type Device = CutInput["device"];

export const postCut = (input: CutInput) =>
  call<{ report: Report }>("/reports", { method: "POST", body: JSON.stringify({ ...input, type: "cut" }) });

export const getRoadsNear = (lat: number, lon: number) =>
  call<{ roads: NearRoad[] }>(`/roads/near?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`);

export const getUploadForm = (space: Space) =>
  call<{ url: string; fields: Record<string, string>; photoKey: string }>("/uploads", {
    method: "POST",
    body: JSON.stringify({ space, purpose: "before" }),
  });

export interface PhotoInput {
  space: Space;
  lat: number;
  lon: number;
  level: "flyover" | "below";
  photoKey: string;
  device: Device;
}

export const postPhoto = (input: PhotoInput) =>
  call<{ report: Report }>("/reports", { method: "POST", body: JSON.stringify({ ...input, type: "photo" }) });

export const postVote = (id: string, vote: "still" | "gone", device: Device) =>
  call<{ report: Report }>(`/reports/${id}/votes`, { method: "POST", body: JSON.stringify({ vote, device }) });

export const postFlag = (id: string) =>
  call<{ report: Report }>(`/reports/${id}/flags`, { method: "POST", body: "{}" });

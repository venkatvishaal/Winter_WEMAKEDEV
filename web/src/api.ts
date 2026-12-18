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

/** An API error with its status, so the crew screen can tell a lapsed sign-in (401) from the rest. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit, token?: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-device-id": deviceId(),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  const body = await res.json();
  if (!res.ok) throw new ApiError(body?.error?.message ?? `Request failed (${res.status})`, res.status);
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

/** A crew token makes it an "after" photo. */
export const getUploadForm = (space: Space, crewToken?: string) =>
  call<{ url: string; fields: Record<string, string>; photoKey: string }>(
    "/uploads",
    { method: "POST", body: JSON.stringify({ space, purpose: crewToken ? "after" : "before" }) },
    crewToken,
  );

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

/** A stretch on the crew list: its rank and every open report, gone and flagged ones included. */
export interface CrewStretch extends MapStretch {
  rank: number;
  reports: Report[];
}

export const crewSignIn = (passcode: string) =>
  call<{ token: string; expiresAt: string }>("/crew/session", { method: "POST", body: JSON.stringify({ passcode }) });

export const getCrewList = (space: Space, token: string) =>
  call<{ serverTime: string; stretches: CrewStretch[] }>(`/crew/list?space=${space}`, undefined, token);

export const clearReport = (id: string, token: string, photoKey?: string) =>
  call<{ report: Report }>(
    `/crew/reports/${id}/clear`,
    { method: "POST", body: JSON.stringify(photoKey ? { photoKey } : {}) },
    token,
  );

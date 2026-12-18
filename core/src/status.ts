import type { Status } from "./types.ts";

// docs/API.md "Status".
const MIN = 60_000;
export const CUT_NEW_MS = 45 * MIN;
export const PHOTO_NEW_MS = 180 * MIN;
export const STILL_FRESH_MS = 180 * MIN;
export const HIDE_AT_FLAGS = 3;
export const GONE_AT_VOTES = 2;

export interface StatusInput {
  type: "cut" | "photo";
  createdAt: string;
  stillCount: number;
  goneCount: number;
  flagCount?: number;
  lastStillAt?: string | null;
  clearedAt?: string | null;
}

/** The status people see. Never trust the stored `status` or DynamoDB TTL for this. */
export function effectiveStatus(r: StatusInput, now: Date): Status {
  const age = (iso: string) => now.getTime() - Date.parse(iso);
  if (r.clearedAt) return "cleared";
  if ((r.flagCount ?? 0) >= HIDE_AT_FLAGS) return "hidden";
  if (r.goneCount >= GONE_AT_VOTES) return "gone";
  if (r.stillCount >= 1 && r.lastStillAt && age(r.lastStillAt) < STILL_FRESH_MS) return "confirmed";
  if (age(r.createdAt) < (r.type === "cut" ? CUT_NEW_MS : PHOTO_NEW_MS)) return "new";
  return "unchecked";
}

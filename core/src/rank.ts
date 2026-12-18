import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import { effectiveStatus, type StatusInput } from "./status.ts";
import type { Reason, Status, Stretch, Strip } from "./types.ts";

// docs/API.md "Ranking". Lower index is a better (more urgent) reason.
const REASON_ORDER: Reason[] = ["confirmed_photo", "new_photo", "wind_strip", "unchecked", "gone", "hidden"];

export interface RankInput extends StatusInput {
  id: string;
  lat: number;
  lon: number;
  stretchIds: string[];
  strip?: Strip | null;
}

export interface RankedStretch extends Stretch {
  firstReportAt: string;
}

function reasonFor(type: "cut" | "photo", status: Status): Reason | null {
  if (status === "cleared") return null;
  if (status === "gone" || status === "hidden" || status === "unchecked") return status;
  if (type === "cut") return "wind_strip"; // a confirmed kite cut still counts as wind_strip
  return status === "confirmed" ? "confirmed_photo" : "new_photo";
}

/**
 * Stretches for the rider map, best first. Cleared reports are left out, and so are gone and hidden
 * ones unless `keepFlagged` (the crew list), where they rank last as `gone` or `hidden`.
 * `info` gives the name and flyover flag for each stretch id (from data/roads.json).
 */
export function buildStretches(
  reports: RankInput[],
  info: (stretchId: string) => { name: string; isFlyover: boolean } | undefined,
  now: Date,
  { keepFlagged = false } = {},
): RankedStretch[] {
  const open = reports
    .map((r) => ({ r, status: effectiveStatus(r, now) }))
    .filter(({ status }) => status !== "cleared" && (keepFlagged || (status !== "gone" && status !== "hidden")));
  const confirmedPhotos = open
    .filter(({ r, status }) => r.type === "photo" && status === "confirmed")
    .map(({ r }) => r);

  const byId = new Map<string, RankedStretch>();
  for (const { r, status } of open) {
    let reason = reasonFor(r.type, status);
    if (!reason) continue;
    // A confirmed photo inside a kite cut's strip lifts that strip's stretches to confirmed_photo.
    const strip = r.strip;
    if (strip && confirmedPhotos.some((p) => booleanPointInPolygon([p.lon, p.lat], strip.polygon)))
      reason = "confirmed_photo";
    for (const id of r.stretchIds) {
      const meta = info(id);
      if (!meta) continue;
      const s = byId.get(id);
      if (!s) {
        byId.set(id, { id, ...meta, reason, reportIds: [r.id], newestAt: r.createdAt, firstReportAt: r.createdAt });
        continue;
      }
      if (REASON_ORDER.indexOf(reason) < REASON_ORDER.indexOf(s.reason)) s.reason = reason;
      s.reportIds.push(r.id);
      if (r.createdAt > s.newestAt) s.newestAt = r.createdAt;
      if (r.createdAt < s.firstReportAt) s.firstReportAt = r.createdAt;
    }
  }
  for (const s of byId.values()) s.reportIds.sort();
  return rankStretches([...byId.values()]);
}

/** Sort by reason, open report count, flyover first, oldest first report, then name. Never mutates the input. */
export function rankStretches<T extends RankedStretch>(stretches: T[]): T[] {
  return [...stretches].sort(
    (a, b) =>
      REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason) ||
      b.reportIds.length - a.reportIds.length ||
      Number(b.isFlyover) - Number(a.isFlyover) ||
      a.firstReportAt.localeCompare(b.firstReportAt) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
}

/**
 * Stretches that show the same name AND share a report (for example several "Road near X" pieces one strip
 * crossed) become one row: best reason, all report ids, newest and first times, the first id kept.
 * Same-name pieces with no report in common stay apart, so far-off cuts never add up into one higher-ranked row.
 * `combine` merges extra fields such as map lines.
 */
export function mergeSameName<T extends RankedStretch>(
  ranked: T[],
  combine: (into: T, from: T) => void = () => {},
): T[] {
  const rows: T[] = [];
  const byName = new Map<string, T[]>();
  for (const s of ranked) {
    const row = { ...s, reportIds: [...s.reportIds] };
    const same = byName.get(s.name) ?? [];
    byName.set(s.name, same);
    // Every earlier row this piece links to, through a shared report, joins the first of them.
    const linked = same.filter((r) => r.reportIds.some((id) => row.reportIds.includes(id)));
    const into = linked[0];
    if (!into) {
      same.push(row);
      rows.push(row);
      continue;
    }
    for (const from of [...linked.slice(1), row]) {
      if (REASON_ORDER.indexOf(from.reason) < REASON_ORDER.indexOf(into.reason)) into.reason = from.reason;
      into.reportIds = [...new Set([...into.reportIds, ...from.reportIds])].sort();
      if (from.newestAt > into.newestAt) into.newestAt = from.newestAt;
      if (from.firstReportAt < into.firstReportAt) into.firstReportAt = from.firstReportAt;
      into.isFlyover ||= from.isFlyover;
      combine(into, from);
      if (from !== row) {
        same.splice(same.indexOf(from), 1);
        rows.splice(rows.indexOf(from), 1);
      }
    }
  }
  return rankStretches(rows);
}

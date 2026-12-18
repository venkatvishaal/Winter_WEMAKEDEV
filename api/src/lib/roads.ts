import type { RoadSegment } from "@manja/core";
import data from "../../../data/roads.json" with { type: "json" };

// Bundled by esbuild and parsed once per cold start.
export const roads = data as RoadSegment[];

const byStretch = new Map<string, { name: string; isFlyover: boolean }>();
for (const s of roads)
  if (!byStretch.has(s.stretchId)) byStretch.set(s.stretchId, { name: s.name, isFlyover: s.isFlyover });

/** Name and flyover flag for a stretch id. */
export const stretchInfo = (id: string) => byStretch.get(id);

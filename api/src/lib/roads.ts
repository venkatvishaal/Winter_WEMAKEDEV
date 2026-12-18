import { displayName, type RoadSegment } from "@manja/core";
import data from "../../../data/roads.json" with { type: "json" };

// Bundled by esbuild and parsed once per cold start.
export const roads = data as RoadSegment[];

const first = new Map<string, RoadSegment>();
for (const s of roads) if (!first.has(s.stretchId)) first.set(s.stretchId, s);
// Names are worked out on first use (about 0.4 ms each for unnamed roads), not all at cold start.
const names = new Map<string, string>();

/** Name and flyover flag for a stretch id. Unnamed roads are named after the nearest named road. */
export function stretchInfo(id: string): { name: string; isFlyover: boolean } | undefined {
  const seg = first.get(id);
  if (!seg) return undefined;
  let name = names.get(id);
  if (name === undefined) {
    name = displayName(seg, roads);
    names.set(id, name);
  }
  return { name, isFlyover: seg.isFlyover };
}

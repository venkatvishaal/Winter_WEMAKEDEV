// Builds data/roads.json from OpenStreetMap. Run with `npm run roads`. Never hand-edit the output.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { RoadSegment } from "../core/src/types.ts";
import { cutLine } from "./cut.ts";

interface Flyover {
  stretchId: string;
  name: string;
  osmWayIds: number[];
}
interface Way {
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

// Every road a two-wheeler can use, down to small streets and lanes; leaves out footways, tracks, parking aisles and driveways.
const CACHE = "data/.cache/overpass-all-roads.json";
const OUT = "data/roads.json";
const QUERY =
  '[out:json][timeout:180];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|unclassified|residential|living_street|service|road)$"]["service"!~"^(parking_aisle|driveway|drive-through)$"]["access"!~"^(private|no)$"](21.05,78.98,21.22,79.18);out tags geom;';

// Name match on bridge ways, after osmWayIds. Spellings as OSM writes them (Bazar, Mahdibagh, Ram Jhula).
const KEYWORDS: Record<string, string[]> = {
  "flyover-sitabuldi": ["sitabuldi", "gowari"],
  "flyover-sakkardara": ["sakkardara"],
  "flyover-dighori": ["dighori"],
  "flyover-kamptee-road": ["sai mandir"],
  "flyover-kadbi-chowk": ["kadbi"],
  "flyover-dahi-bazaar": ["dahi bazar", "dahi bazaar"],
  "flyover-mehdibagh": ["mehdibagh", "mahdibagh"],
  "flyover-ramjhula": ["ramjhula", "ram jhula"],
  "flyover-kalpana-talkies": ["kalpana"],
  "flyover-sadar": ["sadar"],
  "flyover-manish-nagar": ["manish nagar"],
  "flyover-wadi": ["wadi"],
  "flyover-kawrapeth": ["kawrapeth"],
  "flyover-pardi": ["pardi"],
  "flyover-lakadganj": ["lakadganj", "harihar"],
};

const flyovers: Flyover[] = JSON.parse(readFileSync("data/flyovers.json", "utf8"));

let raw: string;
if (existsSync(CACHE)) {
  raw = readFileSync(CACHE, "utf8");
  console.log(`Using cached Overpass reply ${CACHE}`);
} else {
  const res = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "manja-watch-hackathon" },
    body: new URLSearchParams({ data: QUERY }),
  });
  if (!res.ok)
    throw new Error(`Overpass replied ${res.status}. Run the query at overpass-turbo.eu and save it as ${CACHE}.`);
  raw = await res.text();
  mkdirSync("data/.cache", { recursive: true });
  writeFileSync(CACHE, raw);
}
const ways: Way[] = JSON.parse(raw).elements;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const isBridge = (t: Record<string, string>) => !!t.bridge && t.bridge !== "no";
const namesOf = (t: Record<string, string>) =>
  [t.name, t["name:en"], t.alt_name, t.official_name].filter(Boolean).join(" ").toLowerCase();

function flyoverFor(w: Way): Flyover | undefined {
  const byId = flyovers.find((f) => f.osmWayIds.includes(w.id));
  if (byId) return byId;
  const t = w.tags ?? {};
  if (!isBridge(t)) return undefined;
  const names = namesOf(t);
  return flyovers.find((f) => (KEYWORDS[f.stretchId] ?? []).some((k) => names.includes(k)));
}

const r5 = (n: number) => Math.round(n * 1e5) / 1e5; // about 1 m
const segments: RoadSegment[] = [];
const counts = new Map<string, number>();
for (const w of ways) {
  if (!w.geometry || w.geometry.length < 2) continue;
  const t = w.tags ?? {};
  const fly = flyoverFor(w);
  const name = fly?.name ?? t.name ?? t.ref ?? "Unnamed road";
  const stretchId = fly?.stretchId ?? (t.name ? `road-${slug(t.name)}` : `road-${w.id}`);
  const pieces = cutLine(w.geometry.map((p) => [p.lon, p.lat]));
  pieces.forEach((coords, i) => {
    segments.push({
      id: `${w.id}-${i}`,
      stretchId,
      name,
      isFlyover: isBridge(t),
      coords: coords.map(([lon, lat]) => [r5(lon), r5(lat)]),
    });
  });
  if (fly) counts.set(fly.stretchId, (counts.get(fly.stretchId) ?? 0) + pieces.length);
}

writeFileSync(OUT, JSON.stringify(segments));
const mb = statSync(OUT).size / 1024 / 1024;

console.table(flyovers.map((f) => ({ stretchId: f.stretchId, name: f.name, segments: counts.get(f.stretchId) ?? 0 })));
const missing = flyovers.filter((f) => !counts.has(f.stretchId));
console.log(`Matched ${flyovers.length - missing.length} of ${flyovers.length} flyovers.`);
if (missing.length) console.log(`Not found:\n${missing.map((f) => `  - ${f.name}`).join("\n")}`);
console.log(`Wrote ${segments.length} segments from ${ways.length} ways to ${OUT}, ${mb.toFixed(2)} MB.`);

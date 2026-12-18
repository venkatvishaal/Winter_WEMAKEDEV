// Strip calculator for the drop test. Usage:
//   npm run strip -- --lat 21.1458 --lon 79.0882 --wind 3 --from 270 --height 10 --margin 0
// Leave out --wind (and --from) to use the live Open-Meteo forecast at the pin.
import { parseArgs } from "node:util";
import { computeStrip, downwindBearing } from "@manja/core";

const { values } = parseArgs({
  options: {
    lat: { type: "string", default: "21.1458" },
    lon: { type: "string", default: "79.0882" },
    wind: { type: "string" },
    from: { type: "string" },
    height: { type: "string", default: "50" },
    margin: { type: "string" },
  },
});

const num = (name: string, v: string | undefined) => {
  const n = Number(v);
  if (v === undefined || !Number.isFinite(n)) throw new Error(`--${name} must be a number`);
  return n;
};
const lat = num("lat", values.lat);
const lon = num("lon", values.lon);

let speed: number;
let from: number;
if (values.wind === undefined) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT`;
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Open-Meteo replied ${res.status}`);
  const c = (await res.json()).current;
  speed = c.wind_speed_10m;
  from = c.wind_direction_10m;
  console.log(`forecast ${new Date(`${c.time}Z`).toISOString()} (live, Open-Meteo)`);
} else {
  speed = num("wind", values.wind);
  from = num("from", values.from);
}

const s = computeStrip({
  lat,
  lon,
  windSpeedMs: speed,
  windFromDeg: from,
  heightM: num("height", values.height),
  marginM: values.margin === undefined ? undefined : num("margin", values.margin),
});
console.log(`wind ${speed} m/s from ${from}`);
console.log(`kind ${s.kind}`);
console.log(`drift ${+s.driftM.toFixed(2)}`);
console.log(`bearing ${downwindBearing(from)}`);
console.log(`${s.kind === "circle" ? "radius" : "length"} ${+s.lengthM.toFixed(2)}`);
if (s.kind === "sector") console.log(`half angle ${s.halfAngleDeg}`);

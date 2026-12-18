// Risk test: Open-Meteo answers for Nagpur. Run with `npx tsx scripts/check-wind.ts`.
const url =
  "https://api.open-meteo.com/v1/forecast?latitude=21.1458&longitude=79.0882" +
  "&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT";

const res = await fetch(url);
if (!res.ok) throw new Error(`Open-Meteo replied ${res.status}`);
const body = (await res.json()) as {
  current: { time: string; wind_speed_10m: number; wind_direction_10m: number };
};
const { time, wind_speed_10m: speed, wind_direction_10m: from } = body.current;
const at = new Date(`${time}Z`); // Open-Meteo gives GMT without a zone suffix
const ageMin = Math.round((Date.now() - at.getTime()) / 60000);

console.log(`speed ${speed} m/s, from ${from} deg, at ${at.toISOString()} (${ageMin} min ago)`);
const ok = speed >= 0 && speed <= 30 && from >= 0 && from <= 360 && ageMin >= -15 && ageMin <= 60;
console.log(ok ? "OK" : "OUT OF RANGE");
process.exit(ok ? 0 : 1);

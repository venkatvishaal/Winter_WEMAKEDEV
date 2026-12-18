type LonLat = [number, number];

const EARTH_M = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function distM([lon1, lat1]: LonLat, [lon2, lat2]: LonLat): number {
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(a));
}

/** Cuts a line into consecutive pieces, each at most maxM long. Pieces share their end points. */
export function cutLine(coords: LonLat[], maxM = 100): LonLat[][] {
  // Split long edges first so that no single edge is longer than maxM.
  const pts: LonLat[] = coords.slice(0, 1);
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1] as LonLat;
    const b = coords[i] as LonLat;
    const n = Math.ceil(distM(a, b) / maxM);
    for (let k = 1; k <= n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const out: LonLat[][] = [];
  let seg: LonLat[] = pts.slice(0, 1);
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const last = seg[seg.length - 1] as LonLat;
    const q = pts[i] as LonLat;
    const d = distM(last, q);
    if (len + d > maxM + 1e-6) {
      out.push(seg);
      seg = [last];
      len = 0;
    }
    seg.push(q);
    len += d;
  }
  if (seg.length > 1) out.push(seg);
  return out;
}

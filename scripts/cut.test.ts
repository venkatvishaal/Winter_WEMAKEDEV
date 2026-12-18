import { expect, test } from "vitest";
import { cutLine, distM } from "./cut.ts";

const length = (seg: [number, number][]) =>
  seg.slice(1).reduce((s, p, i) => s + distM(seg[i] as [number, number], p), 0);

test("a 950 m straight edge becomes ten pieces of at most 100 m that join up", () => {
  const line: [number, number][] = [
    [79.0882, 21.1458],
    [79.0882, 21.1458 + 950 / 111195],
  ];
  const segs = cutLine(line);
  expect(segs).toHaveLength(10);
  for (const s of segs) expect(length(s)).toBeLessThanOrEqual(100 + 1e-6);
  for (let i = 1; i < segs.length; i++) expect(segs[i]?.[0]).toEqual(segs[i - 1]?.at(-1));
  expect(segs.reduce((s, x) => s + length(x), 0)).toBeCloseTo(
    distM(line[0] as [number, number], line[1] as [number, number]),
    3,
  );
});

test("a short line stays one piece with all its points", () => {
  const line: [number, number][] = [
    [79.0, 21.0],
    [79.0001, 21.0],
    [79.0002, 21.0001],
  ];
  expect(cutLine(line)).toEqual([line]);
});

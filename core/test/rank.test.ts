import { expect, test } from "vitest";
import { buildStretches, mergeSameName, type RankedStretch, type RankInput, rankStretches } from "../src/rank.ts";

// Cases from docs/TESTING.md "Ranking".
const now = new Date("2026-12-19T10:00:00.000Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

const info = (id: string) =>
  ({
    "flyover-a": { name: "A flyover", isFlyover: true },
    "flyover-b": { name: "B flyover", isFlyover: true },
    "road-c": { name: "C road", isFlyover: false },
  })[id];

let n = 0;
const report = (type: "cut" | "photo", stretchId: string, extra: Partial<RankInput> = {}): RankInput => ({
  id: `r${++n}`,
  type,
  lat: 21.1,
  lon: 79.1,
  createdAt: ago(10),
  stillCount: 0,
  goneCount: 0,
  stretchIds: [stretchId],
  ...extra,
});

test("one confirmed photo ranks above four wind strips on another flyover", () => {
  const out = buildStretches(
    [
      ...Array.from({ length: 4 }, () => report("cut", "flyover-a")),
      report("photo", "flyover-b", { stillCount: 1, lastStillAt: ago(5) }),
    ],
    info,
    now,
  );
  expect(out.map((s) => [s.id, s.reason])).toEqual([
    ["flyover-b", "confirmed_photo"],
    ["flyover-a", "wind_strip"],
  ]);
});

test("with equal reasons, two reports beat one, and a flyover beats a road", () => {
  const out = buildStretches(
    [report("cut", "road-c"), report("cut", "flyover-b"), report("cut", "flyover-a"), report("cut", "flyover-a")],
    info,
    now,
  );
  expect(out.map((s) => s.id)).toEqual(["flyover-a", "flyover-b", "road-c"]);
});

test("the same input in a different order gives the same output", () => {
  const s = (id: string, reason: RankedStretch["reason"], first: number): RankedStretch => ({
    id,
    name: id,
    isFlyover: true,
    reason,
    reportIds: [`${id}-1`],
    newestAt: ago(first),
    firstReportAt: ago(first),
  });
  const input = [s("x", "wind_strip", 5), s("y", "wind_strip", 5), s("z", "unchecked", 50), s("w", "wind_strip", 30)];
  const expected = rankStretches(input).map((x) => x.id);
  expect(expected).toEqual(["w", "x", "y", "z"]);
  expect(rankStretches([...input].reverse()).map((x) => x.id)).toEqual(expected);
});

test("cleared and gone reports drop off the rider list", () => {
  const out = buildStretches(
    [report("cut", "flyover-a", { clearedAt: ago(1) }), report("photo", "flyover-b", { goneCount: 2 })],
    info,
    now,
  );
  expect(out).toEqual([]);
});

const piece = (
  id: string,
  reason: RankedStretch["reason"],
  reportIds: string[],
  min: number,
  name = "Road near X",
  isFlyover = false,
): RankedStretch => ({ id, name, isFlyover, reason, reportIds, newestAt: ago(min), firstReportAt: ago(min) });

test("same-name stretches that share a report merge into one row", () => {
  const merged = mergeSameName([
    piece("a", "unchecked", ["r1"], 50),
    piece("b", "wind_strip", ["r1", "r2"], 5),
    piece("c", "wind_strip", ["r2"], 5),
  ]);
  expect(merged).toEqual([
    {
      id: "a",
      name: "Road near X",
      isFlyover: false,
      reason: "wind_strip",
      reportIds: ["r1", "r2"],
      newestAt: ago(5),
      firstReportAt: ago(50),
    },
  ]);
});

test("a later piece that links two same-name rows joins them into the first", () => {
  // `lines` stands in for the map lines /map merges with `combine`: every merged piece must reach the kept row.
  const withLines = (p: RankedStretch) => ({ ...p, lines: [p.id] });
  const merged = mergeSameName(
    [
      withLines(piece("a", "wind_strip", ["r1"], 10)),
      withLines(piece("b", "wind_strip", ["r2"], 10)),
      withLines(piece("c", "wind_strip", ["r1", "r2"], 10)),
    ],
    (into, from) => {
      into.lines = [...into.lines, ...from.lines];
    },
  );
  expect(merged.map((s) => [s.id, s.reportIds, s.lines])).toEqual([["a", ["r1", "r2"], ["a", "b", "c"]]]);
});

test("same-name pieces from unrelated cuts stay apart and do not outrank a flyover with one report", () => {
  // Two cuts far apart, both on lanes shown as "Road near X", and one cut on a flyover.
  const merged = mergeSameName([
    piece("lane-1", "wind_strip", ["r1"], 10),
    piece("lane-2", "wind_strip", ["r2"], 10),
    piece("fly", "wind_strip", ["r3"], 10, "A flyover", true),
  ]);
  expect(merged.map((s) => s.id)).toEqual(["fly", "lane-1", "lane-2"]);
  expect(merged.every((s) => s.reportIds.length === 1)).toBe(true);
});

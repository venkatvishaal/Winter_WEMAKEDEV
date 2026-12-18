import { expect, test } from "vitest";
import { minutesToClear } from "./crew.ts";

const now = new Date("2026-12-19T06:00:00.000Z");
const r = (id: string, minsAgo: number, stretchIds: string[], clearedAt: string | null = null) => ({
  id,
  createdAt: new Date(now.getTime() - minsAgo * 60_000).toISOString(),
  stretchIds,
  clearedAt,
});

test("counts from the first open report sharing a stretch", () => {
  const me = r("b", 10, ["sadar"]);
  expect(minutesToClear(me, [me, r("a", 40, ["sadar", "x"]), r("c", 90, ["other"])], now)).toBe(40);
});

test("ignores cleared reports and counts a lone report from itself", () => {
  const me = r("b", 10, []);
  expect(minutesToClear(me, [r("a", 40, ["sadar"], now.toISOString())], now)).toBe(10);
  const onRoad = r("d", 5, ["sadar"]);
  expect(minutesToClear(onRoad, [r("a", 40, ["sadar"], now.toISOString())], now)).toBe(5);
});

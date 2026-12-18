import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

// Posts a real kite cut in the `demo` space against the API in VITE_API_URL. It shows "Test post" and expires in 7 days.
const roads = JSON.parse(readFileSync("data/roads.json", "utf8")) as { stretchId: string; coords: number[][] }[];
const sadarCoords = roads.find((r) => r.stretchId === "flyover-sadar")?.coords ?? [];
const sadar = sadarCoords[Math.floor(sadarCoords.length / 2)] ?? []; // the middle of the flyover
const UPWIND_M = 20; // the strip runs downwind from the pin, so start a little upwind of the flyover (judge path step 3)
const CLOSE_M = 10;
const M_PER_DEG = 111_320;

/** The point `m` metres from (lat, lon) towards bearing `deg`. */
const offset = (lat: number, lon: number, deg: number, m: number) => {
  const b = (deg * Math.PI) / 180;
  return {
    lat: lat + (m * Math.cos(b)) / M_PER_DEG,
    lon: lon + (m * Math.sin(b)) / (M_PER_DEG * Math.cos((lat * Math.PI) / 180)),
  };
};
const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot((a.lat - b.lat) * M_PER_DEG, (a.lon - b.lon) * M_PER_DEG * Math.cos((a.lat * Math.PI) / 180));
const START = { lat: 21.1458, lon: 79.0882, zoom: 13 }; // the map's opening view in App.tsx

// Web Mercator world pixels (512 px tiles, as MapLibre uses).
const px = (lat: number, lon: number) => {
  const scale = 512 * 2 ** START.zoom;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
};

/** The pin position the app asked /roads/near about, which is the exact map centre. */
const nearPin = (url: string) => {
  const q = new URL(url).searchParams;
  return { lat: Number(q.get("lat")), lon: Number(q.get("lon")) };
};
const roadsNear = (page: Page) => page.waitForRequest((r) => r.url().includes("/roads/near"));

/** While placing, drags until the centre pin is within CLOSE_M of the target, checking each stop against /roads/near. */
async function centreOn(page: Page, target: { lat: number; lon: number }, first: Promise<{ url(): string }>) {
  let pin = nearPin((await first).url());
  await page.waitForTimeout(500); // let the panel slide up and the map resize before dragging
  for (let i = 0; i < 4 && metres(pin, target) > CLOSE_M; i++) {
    await drag(page, pin, target);
    // The app asks /roads/near 300 ms after the map stops, so this is the request for where the drag ended, not an older one.
    pin = nearPin((await roadsNear(page)).url());
  }
  expect(metres(pin, target)).toBeLessThanOrEqual(CLOSE_M);
}

/** One drag that moves the map from showing `from` at the centre to showing `to` there. */
async function drag(page: Page, from: { lat: number; lon: number }, to: { lat: number; lon: number }) {
  const { lat, lon } = to;
  const box = await page.locator(".map").boundingBox();
  if (!box) throw new Error("map not on screen");
  const a = px(from.lat, from.lon);
  const b = px(lat, lon);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - (b.x - a.x), cy - (b.y - a.y), { steps: 20 });
  await page.waitForTimeout(400); // stop before letting go, so the map does not glide on
  await page.mouse.up();
}

test("post a kite cut near Sadar flyover and see it in the avoid list", async ({ page }) => {
  const [lon, lat] = sadar;
  if (lat === undefined || lon === undefined) throw new Error("flyover-sadar missing from data/roads.json");
  const mapReply = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/map"));
  await page.goto("/?space=demo");
  const wind = ((await (await mapReply).json()) as { windStatus: { fromDeg: number; source: string } | null })
    .windStatus;
  const upwind = wind && wind.source !== "none" ? UPWIND_M : 0; // no wind: the strip is a circle round the pin
  const target = offset(lat, lon, wind?.fromDeg ?? 0, upwind);
  await expect(page.getByText("Loading map")).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText("Test post").first()).toBeVisible();

  const first = roadsNear(page);
  await page.getByRole("button", { name: "Kite cut here" }).click();
  await centreOn(page, target, first);
  await expect(page.getByRole("radio", { name: /Sadar flyover/ })).toBeVisible({ timeout: 15_000 }); // the pin is on the flyover; allow an API cold start
  await page.getByRole("radio", { name: "Not sure" }).check(); // so only the strip can put it on the list
  await page.locator('input[name="height"]').first().check();
  const posted = page.waitForResponse((r) => r.url().endsWith("/reports") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Post kite cut" }).click();
  const res = await posted;
  expect(res.status()).toBe(201);
  const { report } = await res.json();
  expect(report.strip?.polygon?.type).toBe("Polygon");
  expect(report.stretchIds).toContain("flyover-sadar");

  await expect(page.getByText(/^Kite cut posted/)).toBeVisible({ timeout: 10_000 });
  const row = page.locator(".list li.row").filter({ hasText: "Sadar flyover" });
  await expect(row.first()).toBeVisible();
  await expect(row.first()).toContainText("String may have fallen here");
  await expect(row.first()).toContainText("just now"); // this post, not an older one
});

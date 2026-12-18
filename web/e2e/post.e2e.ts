import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

// Posts a real kite cut in the `demo` space against the API in VITE_API_URL. It shows "Test post" and expires in 7 days.
const roads = JSON.parse(readFileSync("data/roads.json", "utf8")) as { stretchId: string; coords: number[][] }[];
const sadar = roads.find((r) => r.stretchId === "flyover-sadar")?.coords[0] ?? [];
const START = { lat: 21.1458, lon: 79.0882, zoom: 13 }; // the map's opening view in App.tsx

// Web Mercator world pixels (512 px tiles, as MapLibre uses).
const px = (lat: number, lon: number) => {
  const scale = 512 * 2 ** START.zoom;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
};

/** Drags the map so the fixed centre pin sits on the given point. */
async function centreOn(page: Page, lat: number, lon: number) {
  const box = await page.locator(".map").boundingBox();
  if (!box) throw new Error("map not on screen");
  const from = px(START.lat, START.lon);
  const to = px(lat, lon);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - (to.x - from.x), cy - (to.y - from.y), { steps: 20 });
  await page.waitForTimeout(400); // stop before letting go, so the map does not glide on
  await page.mouse.up();
}

test("post a kite cut near Sadar flyover and see it in the avoid list", async ({ page }) => {
  const [lon, lat] = sadar;
  if (lat === undefined || lon === undefined) throw new Error("flyover-sadar missing from data/roads.json");
  await page.goto("/?space=demo");
  await expect(page.getByText("Loading map")).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText("Test post").first()).toBeVisible();

  await centreOn(page, lat, lon);
  await page.getByRole("button", { name: "Kite cut here" }).click();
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

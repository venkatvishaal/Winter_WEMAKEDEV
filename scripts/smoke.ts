// Checks the live API in the demo space: health, post, read back, bad input. Deletes what it made.
// Reads VITE_API_URL from the environment or web/.env.local. Deleting uses your local AWS credentials.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";

if (existsSync("web/.env.local")) process.loadEnvFile("web/.env.local");
const BASE = process.env.VITE_API_URL;
if (!BASE) throw new Error("Set VITE_API_URL");
const region = process.env.AWS_REGION ?? "ap-southeast-2";
const headers = { "content-type": "application/json", "x-device-id": randomUUID() };

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed++;
}

const health = await fetch(`${BASE}/health`);
const h = await health.json();
check("GET /health", health.status === 200 && h.ok === true, `version ${h.version}`);

const cut = { space: "demo", type: "cut", lat: 21.1458, lon: 79.0882 };
const post = await fetch(`${BASE}/reports`, { method: "POST", headers, body: JSON.stringify(cut) });
const { report } = await post.json();
check("POST /reports kite cut", post.status === 201 && typeof report?.id === "string", `status ${post.status}`);

if (report?.id) {
  const map = await (await fetch(`${BASE}/map?space=demo`, { headers })).json();
  const found = map.reports?.find((r: { id: string }) => r.id === report.id);
  check("GET /map shows the new cut", found?.mine === true && !("reporterHash" in found));
}

const bad = await fetch(`${BASE}/reports`, { method: "POST", headers, body: JSON.stringify({ ...cut, lat: 95 }) });
check("POST /reports lat 95", bad.status === 400 && (await bad.json()).error?.code === "invalid_input");

if (report?.id) {
  const key = JSON.stringify({ pk: { S: `R#demo#nagpur#${report.id.slice(0, 8)}` }, sk: { S: report.id } });
  try {
    execFileSync("aws", ["dynamodb", "delete-item", "--table-name", "ManjaWatch", "--key", key, "--region", region]);
    check("Delete own test item", true);
  } catch {
    check("Delete own test item", false);
  }
}

process.exit(failed ? 1 : 0);

// Builds web/dist and uploads it to Amplify Hosting as a manual (prebuilt) deploy. No Git link, no build minutes.
// Reads VITE_API_URL, AMPLIFY_APP_ID and AMPLIFY_BRANCH from the environment or web/.env.local.
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

if (existsSync("web/.env.local")) process.loadEnvFile("web/.env.local");
const appId = process.env.AMPLIFY_APP_ID;
const branch = process.env.AMPLIFY_BRANCH ?? "main";
const region = process.env.AWS_REGION ?? "ap-southeast-2";
if (!appId || !process.env.VITE_API_URL) throw new Error("Set AMPLIFY_APP_ID and VITE_API_URL in web/.env.local");

execSync("npm run build -w web", { stdio: "inherit" });

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
}

/** Minimal zip writer (deflate), so the deploy needs no zip tool and paths always use forward slashes. */
function zip(root: string): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const path of files(root)) {
    const name = Buffer.from(relative(root, path).replaceAll("\\", "/"));
    const raw = readFileSync(path);
    const data = deflateRawSync(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4); // version needed
    head.writeUInt16LE(8, 8); // deflate
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    head.copy(dir, 10, 8, 28); // method, time, date, crc, sizes, name length
    dir.writeUInt32LE(offset, 42);
    local.push(head, name, data);
    central.push(dir, name);
    offset += head.length + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

const aws = (...args: string[]) =>
  JSON.parse(execFileSync("aws", [...args, "--region", region, "--output", "json"]).toString());

// Web headers from docs/SECURITY.md. Amplify applies them from the next deployment, so set them first.
const bucket = aws(
  "cloudformation",
  "describe-stack-resource",
  "--stack-name",
  "manja-watch",
  "--logical-resource-id",
  "PhotoBucket",
).StackResourceDetail.PhysicalResourceId;
const s3 = `https://${bucket}.s3.${region}.amazonaws.com`;
const api = new URL(process.env.VITE_API_URL).origin;
const csp = [
  "default-src 'self'",
  `connect-src 'self' ${api} ${s3} https://tiles.openfreemap.org`,
  `img-src 'self' data: blob: ${s3}`,
  "worker-src 'self' blob:",
  "style-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join("; ");
const headers = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "geolocation=(self), camera=(self)",
  "Content-Security-Policy": csp,
};
const customHeaders = `customHeaders:\n  - pattern: '**'\n    headers:\n${Object.entries(headers)
  .map(([k, v]) => `      - key: '${k}'\n        value: "${v}"\n`)
  .join("")}`;
aws("amplify", "update-app", "--app-id", appId, "--custom-headers", customHeaders);

const body = zip("web/dist");
const { jobId, zipUploadUrl } = aws("amplify", "create-deployment", "--app-id", appId, "--branch-name", branch);
const put = await fetch(zipUploadUrl, {
  method: "PUT",
  body: new Uint8Array(body),
  headers: { "content-type": "application/zip" },
});
if (!put.ok) throw new Error(`Upload failed: ${put.status}`);
aws("amplify", "start-deployment", "--app-id", appId, "--branch-name", branch, "--job-id", jobId);

for (;;) {
  const { job } = aws("amplify", "get-job", "--app-id", appId, "--branch-name", branch, "--job-id", jobId);
  const status = job.summary.status;
  if (status === "SUCCEED") break;
  if (["FAILED", "CANCELLED"].includes(status)) throw new Error(`Amplify deploy ${status}`);
  await new Promise((r) => setTimeout(r, 3000));
}
console.log(`Deployed job ${jobId}: https://${branch}.${appId}.amplifyapp.com`);

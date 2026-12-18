// Phase 03 check: S3 accepts a 1 MB JPEG through the signed form and refuses a 6 MB file and a PNG.
// The files are filler bytes with a JPEG or PNG header (labelled test data, not photos). Uses the demo space.
const API = process.env.API_URL ?? "https://iv9ze22a03.execute-api.ap-southeast-2.amazonaws.com";

async function tryUpload(label: string, bytes: number, type: string, header: number[]) {
  const form = await fetch(`${API}/uploads`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-device-id": crypto.randomUUID() },
    body: JSON.stringify({ space: "demo", purpose: "before" }),
  });
  const { url, fields, photoKey } = (await form.json()) as {
    url: string;
    fields: Record<string, string>;
    photoKey: string;
  };
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.append(k, k === "Content-Type" ? type : v);
  const file = new Uint8Array(bytes);
  file.set(header);
  body.append("file", new Blob([file], { type }));
  const res = await fetch(url, { method: "POST", body });
  const code = (await res.text()).match(/<Code>(.*?)<\/Code>/)?.[1] ?? "";
  console.log(`${label}: form ${form.status}, S3 ${res.status} ${code} ${res.ok ? photoKey : ""}`);
  return res.ok;
}

const ok = await tryUpload("1 MB JPEG", 1_000_000, "image/jpeg", [0xff, 0xd8, 0xff]);
const big = await tryUpload("6 MB JPEG", 6_000_000, "image/jpeg", [0xff, 0xd8, 0xff]);
const png = await tryUpload("PNG", 100_000, "image/png", [0x89, 0x50, 0x4e, 0x47]);
console.log(ok && !big && !png ? "PASS" : "FAIL");
process.exitCode = ok && !big && !png ? 0 : 1;

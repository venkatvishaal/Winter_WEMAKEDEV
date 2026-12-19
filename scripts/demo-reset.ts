// Deletes every post in the demo space, with its votes, flags and photos. Never touches live.
// Usage: npm run demo:reset   (uses your local AWS credentials)
import { execFileSync } from "node:child_process";

if (process.argv.slice(2).some((a) => /live/i.test(a))) {
  console.log("demo:reset only ever clears the demo space. Refusing.");
  process.exit(1);
}
const region = process.env.AWS_REGION ?? "ap-southeast-2";
const TABLE = "ManjaWatch";
const bucket =
  process.env.PHOTO_BUCKET ??
  JSON.parse(
    execFileSync("aws", [
      "cloudformation",
      "describe-stack-resource",
      "--stack-name",
      "manja-watch",
      "--logical-resource-id",
      "PhotoBucket",
      "--region",
      region,
    ]).toString(),
  ).StackResourceDetail.PhysicalResourceId;
const ddb = (...args: string[]) =>
  JSON.parse(execFileSync("aws", ["dynamodb", ...args, "--region", region], { maxBuffer: 1 << 28 }).toString() || "{}");
type Key = { pk: { S: string }; sk: { S: string } };

const reportsIn = (space: string): Key[] =>
  ddb(
    "scan",
    "--table-name",
    TABLE,
    "--filter-expression",
    "begins_with(pk, :p)",
    "--expression-attribute-values",
    JSON.stringify({ ":p": { S: `R#${space}#` } }),
    "--projection-expression",
    "pk, sk",
  ).Items;

const keyList = (keys: Key[]) => keys.map((k) => `${k.pk.S}|${k.sk.S}`).sort();
const liveBefore = keyList(reportsIn("live"));
const demo = reportsIn("demo");
let votes = 0;
for (const key of demo) {
  if (!key.pk.S.startsWith("R#demo#")) throw new Error(`Refusing to delete ${key.pk.S}`);
  const children: Key[] = ddb(
    "query",
    "--table-name",
    TABLE,
    "--key-condition-expression",
    "pk = :p",
    "--expression-attribute-values",
    JSON.stringify({ ":p": { S: `V#${key.sk.S}` } }),
    "--projection-expression",
    "pk, sk",
  ).Items;
  for (const c of children) ddb("delete-item", "--table-name", TABLE, "--key", JSON.stringify(c));
  votes += children.length;
  ddb("delete-item", "--table-name", TABLE, "--key", JSON.stringify(key));
}
execFileSync("aws", ["s3", "rm", `s3://${bucket}/demo/`, "--recursive", "--region", region, "--only-show-errors"]);
const liveAfter = keyList(reportsIn("live"));
console.log(`deleted ${demo.length} demo posts, ${votes} votes or flags, and the demo photos`);
const liveSame = liveAfter.length === liveBefore.length && liveAfter.every((k, i) => k === liveBefore[i]);
console.log(
  `live posts before ${liveBefore.length}, after ${liveAfter.length}, ${liveSame ? "same keys" : "KEYS DIFFER"}`,
);
if (!liveSame) process.exit(1);

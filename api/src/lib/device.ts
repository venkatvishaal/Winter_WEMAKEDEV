import { createHmac } from "node:crypto";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

const ssm = new SSMClient({});
const cache = new Map<string, Promise<string>>();

/** A SecureString under SSM_PREFIX, read once per cold start. */
export function secret(name: string): Promise<string> {
  let value = cache.get(name);
  if (!value) {
    value = ssm
      .send(new GetParameterCommand({ Name: `${process.env.SSM_PREFIX}/${name}`, WithDecryption: true }))
      .then((r) => {
        if (!r.Parameter?.Value) throw new Error(`${name} missing`);
        return r.Parameter.Value;
      })
      .catch((e) => {
        cache.delete(name); // retry on the next request instead of caching the failure
        throw e;
      });
    cache.set(name, value);
  }
  return value;
}

/** HMAC-SHA256 of the value with the device salt, first 32 hex characters. docs/API.md `deviceHash`. */
export async function hashDevice(value: string): Promise<string> {
  return createHmac("sha256", await secret("device-salt"))
    .update(value)
    .digest("hex")
    .slice(0, 32);
}

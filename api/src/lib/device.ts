import { createHmac } from "node:crypto";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

const ssm = new SSMClient({});
let salt: Promise<string> | undefined;

function deviceSalt(): Promise<string> {
  salt ??= ssm
    .send(new GetParameterCommand({ Name: `${process.env.SSM_PREFIX}/device-salt`, WithDecryption: true }))
    .then((r) => {
      if (!r.Parameter?.Value) throw new Error("device salt missing");
      return r.Parameter.Value;
    })
    .catch((e) => {
      salt = undefined; // retry on the next request instead of caching the failure
      throw e;
    });
  return salt;
}

/** HMAC-SHA256 of the value with the device salt, first 32 hex characters. docs/API.md `deviceHash`. */
export async function hashDevice(value: string): Promise<string> {
  return createHmac("sha256", await deviceSalt())
    .update(value)
    .digest("hex")
    .slice(0, 32);
}

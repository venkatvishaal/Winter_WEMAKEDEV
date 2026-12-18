import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { db, tableName } from "../lib/db.ts";
import { fetchWind, NAGPUR, WIND_KEY } from "../lib/wind.ts";

// WindFunction: EventBridge Scheduler calls this every 15 minutes. Saves Nagpur centre wind as W#nagpur.
export async function handler(): Promise<{ at: string }> {
  const wind = await fetchWind(NAGPUR.lat, NAGPUR.lon);
  await db.send(new PutCommand({ TableName: tableName(), Item: { ...WIND_KEY, ...wind } }));
  console.log(JSON.stringify({ wind: "saved", at: wind.at }));
  return { at: wind.at };
}

import { z } from "zod";

export const space = z.enum(["live", "demo"]);

/** X-Device-Id: a random UUID kept in the browser. */
export const deviceId = z.uuid();

const device = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracyM: z.number().min(0),
});

export const cutReport = z.strictObject({
  space,
  type: z.literal("cut"),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  height: z.enum(["low", "medium", "high"]).default("medium"),
  roadId: z.string().max(100).optional(),
  device: device.optional(),
});

export type CutReportInput = z.infer<typeof cutReport>;

/** Query string point, e.g. GET /roads/near. */
export const point = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
});

import { z } from "zod";

export const space = z.enum(["live", "demo"]);

/** X-Device-Id: a random UUID kept in the browser. */
export const deviceId = z.uuid();

const lat = z.number().min(-90).max(90);
const lon = z.number().min(-180).max(180);

const device = z.strictObject({ lat, lon, accuracyM: z.number().min(0) });

export const cutReport = z.strictObject({
  space,
  type: z.literal("cut"),
  lat,
  lon,
  height: z.enum(["low", "medium", "high"]).default("medium"),
  roadId: z.string().max(100).optional(),
  device: device.optional(),
});

export const photoReport = z.strictObject({
  space,
  type: z.literal("photo"),
  lat,
  lon,
  level: z.enum(["flyover", "below"]),
  photoKey: z.string().regex(/^(live|demo)\/before\/[0-9A-Z]{26}\.jpg$/),
  device: device.optional(),
});

export const report = z.discriminatedUnion("type", [cutReport, photoReport]);

export type CutReportInput = z.infer<typeof cutReport>;

export const upload = z.strictObject({ space, purpose: z.enum(["before", "after"]) });

export const vote = z.strictObject({ vote: z.enum(["still", "gone"]), device: device.optional() });

export const flag = z.strictObject({});

/** Report id `<yyyymmdd>-<ulid>`. */
export const reportId = z.string().regex(/^\d{8}-[0-9A-Z]{26}$/);

/** Query string point, e.g. GET /roads/near. */
export const point = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
});

export const crewSession = z.strictObject({ passcode: z.string().min(1).max(200) });

export const clear = z.strictObject({
  photoKey: z
    .string()
    .regex(/^(live|demo)\/after\/[0-9A-Z]{26}\.jpg$/)
    .optional(),
});

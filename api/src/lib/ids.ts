import { ulid } from "ulid";

const IST_MS = 5.5 * 3600 * 1000;

/** Calendar day in IST as yyyymmdd. */
export const istDay = (now: Date): string =>
  new Date(now.getTime() + IST_MS).toISOString().slice(0, 10).replaceAll("-", "");

/** Report id `<yyyymmdd in IST>-<ulid>`, so the partition can be worked out from the id. */
export const newReportId = (now: Date): string => `${istDay(now)}-${ulid(now.getTime())}`;

export const reportPk = (space: string, day: string): string => `R#${space}#nagpur#${day}`;

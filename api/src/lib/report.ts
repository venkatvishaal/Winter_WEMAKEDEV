import type { Report } from "@manja/core";

/** Report as stored in DynamoDB: the public fields plus private ones. */
export type ReportItem = Omit<Report, "mine"> & {
  pk: string;
  sk: string;
  reporterHash: string;
  flagCount: number;
  height: string;
  expireAt: number;
};

/** Public view. Never returns device hashes or table keys. */
export function toPublic(item: ReportItem, callerHash: string | undefined): Report {
  const { pk: _pk, sk: _sk, reporterHash, flagCount: _f, height: _h, expireAt: _e, ...rest } = item;
  return { ...rest, mine: callerHash !== undefined && callerHash === reporterHash };
}

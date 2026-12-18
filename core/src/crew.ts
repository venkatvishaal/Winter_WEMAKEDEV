/** Fields minutesToClear reads from each report. */
export interface ClearInput {
  id: string;
  createdAt: string;
  stretchIds: string[];
  clearedAt?: string | null;
}

/**
 * Minutes from the first open report on the same stretch (docs/API.md "POST /crew/reports/{id}/clear") to `now`.
 * "Same stretch" means sharing any stretch id; a report on no known road counts from itself.
 */
export function minutesToClear(report: ClearInput, others: ClearInput[], now: Date): number {
  const shared = new Set(report.stretchIds);
  let first = report.createdAt;
  for (const o of others)
    if (!o.clearedAt && o.createdAt < first && o.stretchIds.some((id) => shared.has(id))) first = o.createdAt;
  return Math.max(0, Math.round((now.getTime() - Date.parse(first)) / 60_000));
}

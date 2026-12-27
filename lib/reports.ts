/** Finished and unfinished analysis reports, kept beside chats in IndexedDB. */

import type { Report } from "./analysis/types";
import { announceChange, deleteItem, nextEdit, putItem, REPORTS_STORE, transact } from "./db";

/** Newest first. */
export async function listReports(): Promise<Report[]> {
  const all = await transact<Report[]>([REPORTS_STORE], "readonly", (tx) =>
    tx.objectStore(REPORTS_STORE).getAll(),
  );
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getReport(id: string): Promise<Report | null> {
  const found = await transact<Report | undefined>([REPORTS_STORE], "readonly", (tx) =>
    tx.objectStore(REPORTS_STORE).get(id),
  );
  return found ?? null;
}

/** Progress isn't announced: copying a report elsewhere waits until the run stops. */
export function putReport(report: Report): Promise<void> {
  return putItem("report", report, { announce: report.state !== "running" });
}

export function deleteReport(id: string): Promise<void> {
  return deleteItem("report", id);
}

/**
 * Changes a report in one step, so nothing saved in between is lost. `change`
 * may return null to leave it. Resolves with the report as it is afterwards.
 */
export async function updateReport(
  id: string,
  change: (report: Report) => Report | null,
): Promise<Report | null> {
  let result: Report | null = null;
  let changed = false;
  await transact([REPORTS_STORE], "readwrite", (tx) => {
    const store = tx.objectStore(REPORTS_STORE);
    const req = store.get(id);
    req.onsuccess = () => {
      const now = (req.result as Report | undefined) ?? null;
      const next = now && change(now);
      result = now;
      if (!now || !next) return;
      result = { ...next, updatedAt: nextEdit(now.updatedAt) };
      changed = true;
      store.put(result);
    };
  });
  if (changed) announceChange();
  return result;
}

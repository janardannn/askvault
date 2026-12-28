/** Finished and unfinished analysis reports, kept beside chats in IndexedDB. */

import type { Report } from "./analysis/types";
import { announceChange, deleteItem, DELETIONS_STORE, nextEdit, putItem, REPORTS_STORE, transact, type Deletion } from "./db";
import { toRecord } from "./storage/records";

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

/** Adds reports from an export file, merging by id. The newer of two versions stays, and so does one that is being written. */
export async function importReports(list: unknown): Promise<{ added: number; damaged: number }> {
  if (!Array.isArray(list)) throw new Error("There are no reports in this file.");
  const sound = list.filter((r) => toRecord("report", (r as Partial<Report> | null)?.id ?? "", r)) as Report[];
  let added = 0;
  await transact([REPORTS_STORE, DELETIONS_STORE], "readwrite", (tx) => {
    const reports = tx.objectStore(REPORTS_STORE);
    const deletions = tx.objectStore(DELETIONS_STORE);
    for (const report of sound) {
      const now: IDBRequest<Report | undefined> = reports.get(report.id);
      const gone: IDBRequest<Deletion | undefined> = deletions.get(["report", report.id]);
      // requests finish in order, so both are known by now
      gone.onsuccess = () => {
        if (now.result && (now.result.state === "running" || now.result.updatedAt >= report.updatedAt)) return;
        // importing a report that was deleted since is a request to have it back
        const isBack = gone.result && gone.result.at >= report.updatedAt;
        reports.put(isBack ? { ...report, updatedAt: nextEdit(gone.result!.at) } : report);
        if (gone.result) deletions.delete(["report", report.id]);
        added++;
      };
    }
  });
  if (added) announceChange();
  return { added, damaged: list.length - sound.length };
}

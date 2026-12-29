/** Finished and unfinished reports, saved beside the chats. */

import type { Report } from "./analysis/types";
import { desk } from "./desk";
import { checkReport, nextEdit } from "./records";

/** Newest first. Rejects when they can't be loaded. */
export async function listReports(): Promise<Report[]> {
  return (await desk().list<Report>("report")).sort((a, b) => b.createdAt - a.createdAt);
}

/** Null when there is none. Rejects when it can't be loaded. */
export const getReport = (id: string): Promise<Report | null> => desk().get<Report>("report", id);

export async function putReport(report: Report): Promise<void> {
  await desk().change<Report>("report", report.id, () => report);
}

export const deleteReport = (id: string): Promise<void> => desk().remove("report", id);

/**
 * Changes a report in one step, so nothing saved in between is lost. `change`
 * may return null to leave it, and can run more than once. Resolves with the
 * report as it is afterwards, or null when there is none. With `sure` it waits
 * until that is saved, and rejects when it can't be.
 */
export async function updateReport(id: string, change: (report: Report) => Report | null, opts?: { sure?: boolean }): Promise<Report | null> {
  await desk().change<Report>(
    "report",
    id,
    (now) => {
      const next = now && change(now);
      return next ? { ...next, updatedAt: nextEdit(now.updatedAt) } : null;
    },
    opts,
  );
  return getReport(id);
}

/** Adds reports from an export file, merging by id. The newer of two versions stays, and so does one that is being written. */
export async function importReports(list: unknown): Promise<{ added: number; damaged: number }> {
  if (!Array.isArray(list)) throw new Error("There are no reports in this file.");
  await desk().loaded("report"); // or what is saved already could be taken for new
  const sound = list.flatMap((r) => checkReport(r) ?? []);
  let added = 0;
  for (const report of sound) {
    const saved = await desk().change<Report>("report", report.id, (now, gone) => {
      if (now && (now.state === "running" || now.updatedAt >= report.updatedAt)) return null;
      // importing a report that was deleted since is a request to have it back
      return gone && gone.at >= report.updatedAt ? { ...report, updatedAt: nextEdit(gone.at) } : report;
    });
    if (saved) added++;
  }
  return { added, damaged: list.length - sound.length };
}

/** One file with every chat and report, to keep or to take to another browser. */

import { importChats, listChats } from "./chats";
import { importReports, listReports } from "./reports";

export interface Imported {
  chats: number;
  reports: number;
  /** Left out, because showing them could fail. */
  damaged: number;
}

export async function makeBackup() {
  const [chats, reports] = await Promise.all([listChats(), listReports()]);
  // a reading goes on in the tab that started it, and nowhere else
  const kept = reports.map((r) => (r.state === "running" ? { ...r, state: "paused" as const } : r));
  return { app: "askvault", version: 1, exportedAt: new Date().toISOString(), chats, reports: kept };
}

/** Adds what is in such a file. The newer of two versions stays. Files from before Thorough was part of the chat have chats only. */
export async function readBackup(file: unknown): Promise<Imported> {
  // the reports go first, so a chat never shows up without the one it points to
  const reports = await importReports((file as { reports?: unknown } | null)?.reports ?? []);
  const chats = await importChats(file);
  return { chats: chats.added, reports: reports.added, damaged: chats.damaged + reports.damaged };
}

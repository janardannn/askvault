/** One file with every chat and report, to keep or to take to another browser. Like the saved chats, it holds no text of notes. */

import type { Report } from "./analysis/types";
import { getPicture, importChats, listChats, pictureId, type StoredChat } from "./chats";
import { desk } from "./desk";
import { hiddenIn } from "./hidden";
import { withPictures } from "./keep";
import { importReports, listReports } from "./reports";

export interface Imported {
  chats: number;
  reports: number;
  /** Left out, because showing them could fail. */
  damaged: number;
}

/** Rejects when something can't be loaded, so a file never lacks anything without a word. Hidden chats only go along `withHidden`. */
export async function makeBackup({ withHidden }: { withHidden: boolean }) {
  const [saved, reports] = await Promise.all([listChats(), listReports()]);
  await desk().loaded("picture"); // all at once, and not one by one
  if (withHidden) return fileOf(saved, reports, getPicture);
  const hidden = hiddenIn(saved);
  return fileOf(saved.filter((c) => !hidden.chats.has(c.id)), reports.filter((r) => !hidden.reports.has(r.id)), getPicture);
}

/**
 * For when the database is away: every chat and report as it is in this tab, saved
 * or not. `missing` counts the pictures that would have to be loaded for it. Those
 * are saved already, since one that isn't is still here.
 */
export async function makeRescue() {
  const [saved, reports] = await Promise.all([listChats(), listReports()]);
  let missing = 0;
  const file = await fileOf(saved, reports, async (chat, id) => {
    const here = desk().peek<{ url: string }>("picture", pictureId(chat, id));
    if (!here) missing++;
    return here?.value?.url ?? null;
  });
  return { file, missing };
}

async function fileOf(saved: StoredChat[], reports: Report[], picture: (chat: string, id: string) => Promise<string | null>) {
  // the pictures from outside the vault are saved beside the chats, and nowhere else
  const chats = await Promise.all(saved.map(async (chat) => ({ ...chat, messages: await withPictures(chat.messages, (id) => picture(chat.id, id)) })));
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

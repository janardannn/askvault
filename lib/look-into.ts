/** What is in a folder that was just chosen, by names alone. No note is opened for it. */

import { asHandle, folderName, type FolderSource } from "./folder";
import { excludedAnywhere, getSettings } from "./settings";
import { walkNotes } from "./vault-browser";

export interface ChosenFolder {
  name: string;
  notes: number;
  /** Each counts what is in the folders below it too. */
  folders: { path: string; notes: number }[];
  /** Ticked from the start: what the person leaves out of any vault, as far as it is here. */
  leftOut: string[];
}

export async function lookInto(source: FolderSource): Promise<ChosenFolder> {
  const paths = (await walkNotes(asHandle(source), [])).map((n) => n.path);
  const folders = new Map<string, number>();
  for (const path of paths) {
    const parts = path.split("/").slice(0, -1);
    parts.forEach((_, i) => {
      const folder = parts.slice(0, i + 1).join("/");
      folders.set(folder, (folders.get(folder) ?? 0) + 1);
    });
  }
  const same = (a: string, b: string) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
  return {
    name: folderName(source),
    notes: paths.length,
    folders: [...folders].map(([path, notes]) => ({ path, notes })).sort((a, b) => a.path.localeCompare(b.path)),
    leftOut: [...folders.keys()].filter((path) => excludedAnywhere(getSettings()).some((out) => same(out, path))),
  };
}

/** What is in a file that goes with a question. It is held until the file changes, since pictures and PDFs take long to read. */

import type { VaultFiles } from "../vault-files";
import { isPdf, readPdf, readTextFile } from "./documents";
import { isPicture, readPicture, type Picture } from "./pictures";

export interface Contents {
  /** Missing when there are only pictures. */
  text?: string;
  /** For a PDF. */
  pages?: number;
  /** With `page` for a PDF that has no text. */
  pictures: (Picture & { page?: number })[];
  cut?: string;
}

/** Where a file is in the vault. */
export interface InVault {
  files: VaultFiles;
  path: string;
}

/** Without `sees`, a scanned PDF has nothing in it. Throws an error written for the person when it can't be read. */
export function contentsOf(file: File, name: string, sees: boolean, at?: InVault): Promise<Contents> {
  return once(at?.files ?? file, `${version(file, at)}\n${sees}`, async () => {
    if (isPdf(name) || file.type === "application/pdf") {
      const { text, ...rest } = await readPdf(file, name, { sees });
      return text.trim() ? { text, ...rest } : rest;
    }
    if (isPicture(name) || file.type.startsWith("image/")) return { pictures: [await readPicture(file, name)] };
    return { text: await readTextFile(file, name), pictures: [] };
  });
}

/** Stands for exactly these bytes. Two browsers make different pictures of one file, so those can't be compared. */
export function sourceOf(file: File, at?: InVault): Promise<string> {
  return once(at?.files ?? file, `${version(file, at)}\nsource`, async () => {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    return `${file.size}.${[...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  });
}

const version = (file: File, at?: InVault) => (at ? `${at.path}\n${file.lastModified}\n${file.size}` : "");

const FILES_HELD = 24;
const held = new WeakMap<object, Map<string, Promise<unknown>>>();

function once<T>(owner: object, version: string, work: () => Promise<T>): Promise<T> {
  const mine = held.get(owner) ?? new Map<string, Promise<unknown>>();
  held.set(owner, mine);
  const before = mine.get(version) as Promise<T> | undefined;
  if (before) return before;
  const made = work();
  mine.set(version, made);
  made.catch(() => mine.delete(version));
  if (mine.size > FILES_HELD) mine.delete(mine.keys().next().value!);
  return made;
}

/** Text from files that aren't notes: PDFs, and text files from outside the vault. Read in the browser. */

import { tooLarge } from "./limits";
import type { Picture } from "./pictures";

export const isPdf = (name: string) => /\.pdf$/i.test(name);

/** For a scanned PDF: how many pages are sent as pictures. */
export const SCANNED_PAGES = 8;

export interface PdfText {
  /** With "[Page 3]" on a line of its own before each page's text. "" for a scanned PDF. */
  text: string;
  pages: number;
  /** The first pages of a PDF without text, when `sees` is set. */
  pictures: (Picture & { page: number })[];
  /** Set when pages were left out, written for the person. The text says so too. */
  cut?: string;
}

/** Throws an error written for the person when it can't be opened. */
export async function readPdf(file: Blob, name: string, opts: { sees: boolean; signal?: AbortSignal }): Promise<PdfText> {
  const { sees, signal } = opts;
  signal?.throwIfAborted();
  const data = await bytesOf(file, name, "pdf");
  const pdf = await import("./pdf").catch(() => null);
  signal?.throwIfAborted();
  if (!pdf) throw new Error(notLoaded(name));
  try {
    return await pdf.withPdf(data, async (doc) => {
      const pages = doc.numPages;
      const { text, upTo, whole } = await pdf.textOf(doc, signal);
      if (text) {
        if (whole) return { text, pages, pictures: [] };
        return { text: `${text}\n\n[The PDF has ${pages} pages. The rest was left out here.]`, pages, pictures: [], cut: onlyFirst(upTo, pages) };
      }
      const pictures = sees ? await pdf.picturesOf(doc, SCANNED_PAGES, signal) : [];
      return { text, pages, pictures, ...(pictures.length && pictures.length < pages ? { cut: onlyFirst(pictures.length, pages) } : {}) };
    }, signal);
  } catch (err) {
    signal?.throwIfAborted();
    throw new Error(whyNot(err, name));
  }
}

const onlyFirst = (upTo: number, pages: number) =>
  upTo < pages ? `Only the first ${upTo} of ${pages} pages are included.` : "The end was left out, because the text is very long.";

const notLoaded = (name: string) => `"${name}" couldn't be opened, because the PDF reader didn't load. Check your connection and try again.`;

function whyNot(err: unknown, name: string): string {
  const kind = (err as Error)?.name;
  if (kind === "ReaderMissing") return notLoaded(name);
  if (kind === "PasswordException") return `"${name}" is locked with a password. Save a copy without a password and add that.`;
  return `"${name}" can't be opened as a PDF. It may be damaged. Open it in another app, save it as a new PDF and try again.`;
}

/** Throws an error written for the person when it is too large or isn't text. */
export async function readTextFile(file: Blob, name: string): Promise<string> {
  const bytes = new Uint8Array(await bytesOf(file, name, "text"));
  const [a, b] = bytes;
  const wide = a === 0xff && b === 0xfe ? "utf-16le" : a === 0xfe && b === 0xff ? "utf-16be" : null;
  // text files never hold a zero byte, unless every letter takes two
  if (!wide && bytes.includes(0)) throw new Error(`"${name}" isn't a text file, so it can't be read. Save it as text or as a PDF and add that.`);
  let text: string;
  try {
    text = new TextDecoder(wide ?? "utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`"${name}" can't be read as text. If it is a text file, save it again with the encoding UTF-8 and add that.`);
  }
  if (!text.trim()) throw new Error(`"${name}" is empty.`);
  return text.replace(/\r\n?/g, "\n");
}

async function bytesOf(file: Blob, name: string, kind: "pdf" | "text"): Promise<ArrayBuffer> {
  const problem = tooLarge(file.size, name, kind);
  if (problem) throw new Error(problem);
  return file.arrayBuffer().catch(() => {
    throw new Error(`"${name}" couldn't be read. It may have been changed, moved or deleted.`);
  });
}

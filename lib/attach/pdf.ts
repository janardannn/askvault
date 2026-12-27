/**
 * Everything that needs pdf.js. Loaded only when a PDF is used, because it is
 * large. Nothing in a PDF runs, and nothing it points at is loaded: pdf.js gets
 * the file's bytes and no addresses, and its scripting part isn't included.
 */

import { getDocument, PDFWorker, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { pageText, type TextRun } from "./pdf-text";
import { LONGEST, toPicture, type Picture } from "./pictures";

const MOST_PAGES = 300;
const MOST_LETTERS = 2_000_000;
/** In pixels. A small file can hold a picture that would take all of the computer's memory. */
const MOST_IMAGE = 2 ** 27;

/** The part of pdf.js that runs in the background couldn't be loaded. */
class ReaderMissing extends Error {
  name = "ReaderMissing";
}

/** What pdf.js sometimes needs next to the file: tables for Chinese, Japanese and Korean letters, and two picture formats used by scanners. */
class FromThisSite {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const address = await addressOf(filename);
    const res = address ? await fetch(address) : null;
    if (!res?.ok) throw new Error(`${filename} isn't available.`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

async function addressOf(filename: string): Promise<string | URL | null> {
  if (filename === "jbig2.wasm") return new URL("pdfjs-dist/wasm/jbig2.wasm", import.meta.url);
  if (filename === "openjpeg.wasm") return new URL("pdfjs-dist/wasm/openjpeg.wasm", import.meta.url);
  const table = /^([\w-]+)\.bcmap$/.exec(filename)?.[1];
  return table ? (await import(/* webpackMode: "lazy-once" */ `pdfjs-dist/cmaps/${table}.bcmap`)).default : null;
}

/** Opens a PDF for as long as `use` takes. Rejects at once when `signal` aborts. */
export async function withPdf<T>(data: ArrayBuffer, use: (doc: PDFDocumentProxy) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const port = new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
  const verbosity = 0; // only errors in Chrome's console
  const task = getDocument({
    data,
    worker: PDFWorker.create({ port, verbosity }),
    BinaryDataFactory: FromThisSite,
    useWorkerFetch: false,
    maxImageSize: MOST_IMAGE,
    verbosity,
  });
  let stop!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(signal!.reason);
    port.onerror = () => reject(new ReaderMissing());
  });
  signal?.addEventListener("abort", stop);
  try {
    return await Promise.race([task.promise.then(use), stopped]);
  } finally {
    signal?.removeEventListener("abort", stop);
    // a PDF that keeps pdf.js busy forever can't answer, so it isn't waited for
    const closed = task.destroy().catch(() => {});
    void Promise.race([closed, new Promise((done) => setTimeout(done, 1000))]).then(() => port.terminate());
  }
}

/** Every page's text, or "" when no page has any. `upTo` is the last page in it. */
export async function textOf(doc: PDFDocumentProxy, signal?: AbortSignal): Promise<{ text: string; upTo: number; whole: boolean }> {
  const pages: string[] = [];
  let letters = 0;
  let unreadable = 0;
  let scanned = true;
  while (pages.length < Math.min(doc.numPages, MOST_PAGES) && letters <= MOST_LETTERS) {
    const found = await readPage(doc, pages.length + 1).catch(() => null);
    signal?.throwIfAborted();
    if (!found) unreadable++;
    else if (found.printed) scanned = false;
    const all = found ? [found.printed, ...found.added].filter(Boolean).join("\n") : "(This page couldn't be read.)";
    pages.push(all);
    letters += all.length;
  }
  if (unreadable === pages.length) throw new Error("No page could be read.");
  if (scanned) return { text: "", upTo: 0, whole: true };

  const text = pages.map((page, i) => `[Page ${i + 1}]\n${page || "(No text on this page.)"}`).join("\n\n");
  const whole = pages.length === doc.numPages && letters <= MOST_LETTERS;
  return { text: letters > MOST_LETTERS ? cutAtLine(text, MOST_LETTERS) : text, upTo: pages.length, whole };
}

const cutAtLine = (text: string, most: number) => text.slice(0, Math.max(text.lastIndexOf("\n", most), 0) || most);

/** A page's own text, and what people added on top: answers in a form, and notes. */
async function readPage(doc: PDFDocumentProxy, number: number): Promise<{ printed: string; added: string[] }> {
  const page = await doc.getPage(number);
  const [{ items }, marks] = await Promise.all([page.getTextContent(), page.getAnnotations().catch(() => [])]);
  page.cleanup();
  return { printed: pageText(items as TextRun[]), added: marks.flatMap(addedText) };
}

interface Mark {
  subtype: string;
  fieldName?: string;
  /** The label a screen reader gives a field. */
  alternativeText?: string;
  fieldValue?: unknown;
  /** Only for a box or a round button: the value this one stands for. */
  exportValue?: string;
  buttonValue?: string;
  password?: boolean;
  hidden?: boolean;
  contentsObj?: { str: string };
}

function addedText(mark: Mark): string[] {
  if (mark.hidden || mark.password || mark.subtype === "Popup" || mark.subtype === "Link") return [];
  if (mark.subtype !== "Widget") return mark.contentsObj?.str.trim() ? [`[Written on the page] ${mark.contentsObj.str.trim()}`] : [];
  const answer = [mark.fieldValue].flat().filter((v) => typeof v === "string" && v.trim() && v !== "Off").join(", ");
  const standsFor = mark.exportValue ?? mark.buttonValue ?? answer;
  return answer && answer === standsFor ? [`[Form field "${mark.alternativeText || mark.fieldName}"] ${answer}`] : [];
}

/** The first pages drawn as pictures, for a PDF that has no text. */
export async function picturesOf(doc: PDFDocumentProxy, most: number, signal?: AbortSignal): Promise<(Picture & { page: number })[]> {
  const pictures: (Picture & { page: number })[] = [];
  for (let number = 1; number <= Math.min(doc.numPages, most); number++) {
    signal?.throwIfAborted();
    pictures.push({ ...(await pictureOf(doc, number)), page: number });
  }
  return pictures;
}

async function pictureOf(doc: PDFDocumentProxy, number: number): Promise<Picture> {
  const page = await doc.getPage(number);
  const { width, height } = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: LONGEST / Math.max(width, height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  // "display" would wait until this tab is in front
  await page.render({ canvas, viewport, intent: "print" }).promise;
  page.cleanup();
  const picture = await toPicture(canvas, canvas.width, canvas.height);
  canvas.width = canvas.height = 0; // gives the memory back now
  return picture;
}

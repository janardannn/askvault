import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isPdf, readPdf, readTextFile } from "@/lib/attach/documents";
import { until } from "./helpers";
import { placed, samplePdf, workerHere, written } from "./pdf-samples";

const { WorkerHere, running } = await workerHere();
beforeEach(() => void vi.stubGlobal("Worker", WorkerHere));
afterEach(async () => {
  vi.unstubAllGlobals();
  // whatever happened, nothing stays open
  await until(() => running.size === 0);
});

const read = (file: File, sees = false) => readPdf(file, file.name, { sees });

// ---- PDFs -------------------------------------------------------------------

test("every page's text comes under its number", async () => {
  expect(await read(samplePdf([written(["Harbour report"]), "", written(["The end"])]))).toEqual({
    text: "[Page 1]\nHarbour report\n\n[Page 2]\n(No text on this page.)\n\n[Page 3]\nThe end",
    pages: 3,
    pictures: [],
  });
});

test("lines, paragraphs and words split at the end of a line come out the way they are read", async () => {
  const page = written(["The harbour stays open in winter, and the infor-", "mation desk moves to the north", "pier.", "", "Pier 7-", "9 is closed."]);
  expect((await read(samplePdf([page]))).text).toBe("[Page 1]\nThe harbour stays open in winter, and the information desk moves to the north\npier.\n\nPier 7-\n9 is closed.");
});

test("the cells of a table stay apart", async () => {
  const page = placed([["Month", 72, 700], ["Boats", 220, 700], ["January", 72, 686], ["12", 220, 686]]);
  expect((await read(samplePdf([page]))).text).toBe("[Page 1]\nMonth\tBoats\nJanuary\t12");
});

test("a page that lies on its side reads line by line", async () => {
  const content = "BT /F1 11 Tf 0 1 -1 0 100 72 Tm (First line) Tj 0 1 -1 0 114 72 Tm (second line) Tj 0 1 -1 0 170 72 Tm (New paragraph) Tj ET";
  expect((await read(samplePdf([{ content, extra: "/Rotate 90" }]))).text).toBe("[Page 1]\nFirst line\nsecond line\n\nNew paragraph");
});

test("answers typed into a form and notes on the page are included, but no passwords", async () => {
  const marks = [
    "/Subtype /Widget /FT /Tx /T (f1) /TU (Full name) /V (Ada Berg)",
    "/Subtype /Widget /FT /Tx /T (Left empty)",
    "/Subtype /Widget /FT /Btn /T (Member) /V /Yes /AS /Yes /AP << /N << /Yes 3 0 R /Off 3 0 R >> >>",
    "/Subtype /Widget /FT /Btn /T (Newsletter) /V /Off /AS /Off /AP << /N << /Yes 3 0 R /Off 3 0 R >> >>",
    "/Subtype /Widget /FT /Tx /T (Pin) /Ff 8192 /V (1234)",
    "/Subtype /FreeText /DA (/F1 11 Tf) /Contents (Call before noon)",
  ];
  const { text } = await read(samplePdf([{ content: written(["Sign up"]), marks }], "/AcroForm << /Fields [] /DA (/F1 11 Tf) >>"));
  expect(text).toBe('[Page 1]\nSign up\n[Written on the page] Call before noon\n[Form field "Full name"] Ada Berg\n[Form field "Member"] Yes');
});

test("a long PDF stops after 300 pages, and both the person and the model are told", async () => {
  const { text, pages, cut } = await read(samplePdf(Array.from({ length: 302 }, (_, i) => written([`This is page ${i + 1}`]))));
  expect(pages).toBe(302);
  expect(cut).toBe("Only the first 300 of 302 pages are included.");
  expect(text).toContain("[Page 300]\nThis is page 300\n\n[The PDF has 302 pages. The rest was left out here.]");
  expect(text).not.toContain("page 301");
});

test("a PDF with very much text stops at the end of a line", async () => {
  const full = written(Array.from({ length: 60 }, () => "word ".repeat(400).trim()), { size: 0.2, lead: 1 });
  const { text, cut } = await read(samplePdf(Array.from({ length: 20 }, () => full)));
  expect(text.length).toBeLessThan(2_000_100);
  expect(cut).toBe("Only the first 17 of 20 pages are included.");
  expect(text).toMatch(/word\n\n\[The PDF has 20 pages\. The rest was left out here\.\]$/);
});

test("a PDF without text has none, also when someone put a note on it", async () => {
  const marks = ["/Subtype /FreeText /DA (/F1 11 Tf) /Contents (Signed)"];
  expect(await read(samplePdf(["", { content: "0 0 100 100 re f", marks }]))).toEqual({ text: "", pages: 2, pictures: [] });
});

test("what isn't a PDF, is damaged or has no pages says so", async () => {
  const damaged = '"x.pdf" can\'t be opened as a PDF. It may be damaged. Open it in another app, save it as a new PDF and try again.';
  const whole = samplePdf([written(["Hello"])]);
  for (const file of [new File(["just words"], "x.pdf"), new File([], "x.pdf"), whole.slice(0, 200)])
    await expect(readPdf(file, "x.pdf", { sees: true })).rejects.toThrow(damaged);
});

test("a PDF that needs a password says so", async () => {
  // the /Encrypt entry alone is enough for pdf.js to ask
  const locked = (await samplePdf([written(["Hello"])]).text()).replace(
    "trailer\n<<",
    `trailer\n<< /ID [<00> <00>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${"11".repeat(32)}> /U <${"22".repeat(32)}> >>`,
  );
  await expect(readPdf(new Blob([locked]), "tax.pdf", { sees: false })).rejects.toThrow('"tax.pdf" is locked with a password. Save a copy without a password and add that.');
});

test("stopping ends it at once, with the reason that was given", async () => {
  const file = samplePdf(Array.from({ length: 200 }, () => written(["Hello"])));
  const stop = new AbortController();
  const reason = new DOMException("Not needed any more", "AbortError");
  // as soon as it starts, since all of it takes less time than looking for it now and then
  const started = vi.spyOn(running, "add").mockImplementationOnce((port) => (queueMicrotask(() => stop.abort(reason)), Set.prototype.add.call(running, port)));
  const reading = readPdf(file, "a.pdf", { sees: false, signal: stop.signal });
  await expect(reading).rejects.toBe(reason);
  expect(started).toHaveBeenCalledOnce();
  await expect(readPdf(file, "a.pdf", { sees: false, signal: stop.signal })).rejects.toBe(reason);
});

test("without a connection the PDF reader can't load, and the message says that", async () => {
  vi.stubGlobal("Worker", class {
    onerror: (() => void) | null = null;
    constructor() {
      setTimeout(() => this.onerror?.());
    }
    postMessage() {}
    addEventListener() {}
    removeEventListener() {}
    terminate() {}
  });
  await expect(read(samplePdf([""]))).rejects.toThrow('"sample.pdf" couldn\'t be opened, because the PDF reader didn\'t load. Check your connection and try again.');
});

test("a file that vanished or is too large is refused before anything is loaded", async () => {
  const gone = Object.assign(new Blob(["x"]), { arrayBuffer: () => Promise.reject(new DOMException("", "NotFoundError")) });
  await expect(readPdf(gone, "a.pdf", { sees: false })).rejects.toThrow('"a.pdf" couldn\'t be read. It may have been changed, moved or deleted.');
  const large = Object.defineProperty(new Blob(["x"]), "size", { value: 101 * 1024 * 1024 });
  await expect(readPdf(large, "a.pdf", { sees: false })).rejects.toThrow('"a.pdf" is too large. PDFs can be up to 100 MB.');
});

test("a PDF is told by its name, in any case", () => {
  expect(["a.pdf", "b.PDF", "pdf", "a.pdf.md"].map(isPdf)).toEqual([true, true, false, false]);
});

// ---- text files -------------------------------------------------------------

const bytes = (...parts: (string | number[])[]) => new Blob(parts.map((p) => (typeof p === "string" ? p : new Uint8Array(p))));
const wide = (text: string, little: boolean) => {
  const view = new DataView(new ArrayBuffer(text.length * 2 + 2));
  [0xfeff, ...[...text].map((c) => c.charCodeAt(0))].forEach((code, i) => view.setUint16(i * 2, code, little));
  return new Blob([view]);
};

test("text files are read with or without a mark at the start, and with any line ends", async () => {
  expect(await readTextFile(bytes("Smørbrød 🥪\r\ntwo\rthree\n"), "a.txt")).toBe("Smørbrød 🥪\ntwo\nthree\n");
  expect(await readTextFile(bytes([0xef, 0xbb, 0xbf], "a,b"), "a.csv")).toBe("a,b");
  expect(await readTextFile(wide("héllo", true), "a.csv")).toBe("héllo");
  expect(await readTextFile(wide("héllo", false), "a.csv")).toBe("héllo");
});

test("what isn't text is refused, with a way out", async () => {
  await expect(readTextFile(bytes("PK", [3, 4, 0, 0, 8]), "a.bin")).rejects.toThrow('"a.bin" isn\'t a text file, so it can\'t be read. Save it as text or as a PDF and add that.');
  await expect(readTextFile(bytes("caf", [0xe9]), "old.csv")).rejects.toThrow('"old.csv" can\'t be read as text. If it is a text file, save it again with the encoding UTF-8 and add that.');
  await expect(readTextFile(bytes(" \n\n"), "a.txt")).rejects.toThrow('"a.txt" is empty.');
  await expect(readTextFile(new Blob([new Uint8Array(2 * 1024 * 1024 + 1).fill(97)]), "a.log")).rejects.toThrow('"a.log" is too large. Text files can be up to 2 MB.');
});

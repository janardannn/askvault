/** Tiny PDFs written by hand, and the worker pdf.js needs, for a test without a browser. */

const object = (n: number, body: string) => `${n} 0 obj\n${body}\nendobj\n`;
const stream = (data: string) => `<< /Length ${data.length} >>\nstream\n${data}\nendstream`;

export interface SamplePage {
  /** Drawing commands. */
  content: string;
  /** More of the page's own entries, such as "/Rotate 90". */
  extra?: string;
  /** Form fields and notes. */
  marks?: string[];
}

export function samplePdf(pages: (string | SamplePage)[], catalog = ""): File {
  const objects = ["", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  const add = (body: string) => objects.push(body);
  const kids = pages.map((page) => {
    const { content, extra = "", marks = [] } = typeof page === "string" ? { content: page } : page;
    const annots = marks.map((m) => `${add(`<< /Type /Annot /Rect [100 700 300 720] /F 4 ${m} >>`)} 0 R`).join(" ");
    const contents = add(stream(content));
    return `${add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contents} 0 R /Annots [${annots}] ${extra} >>`)} 0 R`;
  });
  objects[0] = `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`;
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(" ")}] >>`;

  let out = "%PDF-1.7\n";
  const at = objects.map((body, i) => {
    const start = out.length;
    out += object(i + 1, body);
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  const table = `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.join("")}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF`;
  return new File([Uint8Array.from(out + table, (c) => c.charCodeAt(0))], "sample.pdf");
}

/** One line of text under the other. */
export const written = (lines: string[], { x = 72, y = 760, lead = 14, size = 11 } = {}) =>
  `BT /F1 ${size} Tf ${lead} TL ${x} ${y} Td ${lines.map((l) => (l ? `(${l}) Tj T*` : "T*")).join(" ")} ET`;

/** Text at exact places, such as the cells of a table. */
export const placed = (cells: [text: string, x: number, y: number][]) =>
  `BT /F1 11 Tf ${cells.map(([t, x, y]) => `1 0 0 1 ${x} ${y} Tm (${t}) Tj`).join(" ")} ET`;

/** Runs pdf.js's real worker code in this process. */
export async function workerHere() {
  const { WorkerMessageHandler } = (await import("pdfjs-dist/legacy/build/pdf.worker.mjs" as string)) as { WorkerMessageHandler: { initializeFromPort(port: MessagePort): void } };
  const running = new Set<MessagePort>();
  class WorkerHere {
    onerror: (() => void) | null = null;
    constructor() {
      const { port1, port2 } = new MessageChannel();
      WorkerMessageHandler.initializeFromPort(port2);
      port2.start?.();
      port1.start?.();
      running.add(port1);
      return Object.assign(port1, {
        terminate: () => {
          running.delete(port1);
          port1.close();
        },
      }) as unknown as WorkerHere;
    }
  }
  return { WorkerHere, running };
}

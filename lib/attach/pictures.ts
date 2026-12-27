/** Pictures, made small enough to send and to keep in a chat. Nothing is fetched from anywhere. */

import { tooLarge } from "./limits";

export interface Picture {
  url: string; // "data:image/jpeg;base64,…"
  width: number;
  height: number;
  tokens: number;
}

/** The longest side after shrinking. Models gain nothing from more. */
export const LONGEST = 1568;

/** Drawings have no pixels of their own, so a small one is drawn at least this large. */
const DRAWN = 1024;

/** A picture's file size when sent. As base64 that is about 600 KB. */
const MOST_BYTES = 440 * 1024;

/** Roughly what models charge for looking at a picture. */
export const pictureTokens = (width: number, height: number) => Math.ceil((width * height) / 750);

export const isPicture = (name: string) => /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(name);

/** Picture kinds that Chrome can't open. */
export const isForeignPicture = (name: string) => /\.(?:heic|heif|tiff?)$/i.test(name);
export const foreignPicture = (name: string) => `Chrome can't open "${name}". Export it as a JPEG and add that.`;

interface Opened {
  image: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

/** Throws an error written for the person when the picture can't be opened. */
export async function readPicture(file: Blob, name: string): Promise<Picture> {
  const problem = tooLarge(file.size, name, "picture");
  if (problem) throw new Error(problem);
  const isSvg = file.type === "image/svg+xml" || /\.svg$/i.test(name);
  const opened = await (isSvg ? openSvg(file) : openPixels(file)).catch(() => null);
  if (!opened) throw new Error(await whyNot(file, name));
  try {
    return await toPicture(opened.image, opened.width, opened.height);
  } finally {
    opened.close();
  }
}

async function whyNot(file: Blob, name: string): Promise<string> {
  const start = await file.slice(0, 16).text().catch(() => null);
  if (start === null) return `"${name}" couldn't be read. It may have been changed, moved or deleted.`;
  // phones sometimes save HEIC photos under another name
  if (isForeignPicture(name) || /ftyp(?:hei|hev|mif1|msf1)/.test(start)) return foreignPicture(name);
  return `"${name}" can't be opened as a picture. It may be damaged. Save it as a JPEG or PNG and try again.`;
}

/** Turned upright. An animation gives its first frame. */
async function openPixels(file: Blob): Promise<Opened> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  return { image, width: image.width, height: image.height, close: () => image.close() };
}

/**
 * Inside an <img>, Chrome runs no scripts and loads nothing the drawing points
 * at. The address is a data: one because with blob: Chrome doesn't give back the
 * pixels of a drawing with HTML in it, which many diagram tools make.
 */
async function openSvg(file: Blob): Promise<Opened> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withSize(await file.text()))}`;
  await image.decode();
  const { naturalWidth, naturalHeight } = image;
  if (!naturalWidth || !naturalHeight) throw new Error("The drawing has no size.");
  const longest = Math.max(naturalWidth, naturalHeight);
  const scale = Math.min(LONGEST, Math.max(DRAWN, longest)) / longest;
  return { image, width: naturalWidth * scale, height: naturalHeight * scale, close: () => image.removeAttribute("src") };
}

const LENGTH = /^\s*(?:\d*\.)?\d+(?:px|pt|pc|cm|mm|q|in|r?em|ex)?\s*$/i;

/** Without a size of its own, a drawing is cut off at 300 by 150 pixels. */
export function withSize(svg: string): string {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (root.localName !== "svg" || doc.querySelector("parsererror")) throw new Error("This isn't a drawing.");
  if (["width", "height"].every((side) => LENGTH.test(root.getAttribute(side) ?? ""))) return svg;
  const [, , width, height] = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const known = width > 0 && height > 0;
  root.setAttribute("width", String(known ? width : DRAWN));
  root.setAttribute("height", String(known ? height : DRAWN));
  return new XMLSerializer().serializeToString(doc);
}

/** Shrinks what `source` shows until it is small enough. */
export async function toPicture(source: CanvasImageSource, width: number, height: number): Promise<Picture> {
  let scale = Math.min(1, LONGEST / Math.max(width, height));
  for (;;) {
    const canvas = drawn(source, width * scale, height * scale);
    for (const quality of [0.85, 0.7, 0.5]) {
      const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality });
      if (jpeg.size > MOST_BYTES) continue;
      return { url: await toDataUrl(jpeg), width: canvas.width, height: canvas.height, tokens: pictureTokens(canvas.width, canvas.height) };
    }
    scale *= 0.75;
  }
}

function drawn(source: CanvasImageSource, width: number, height: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  const pen = canvas.getContext("2d")!;
  // a JPEG has no transparent parts, and they would turn black
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

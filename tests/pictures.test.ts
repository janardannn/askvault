// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isPicture, LONGEST, pictureTokens, readPicture, withSize } from "@/lib/attach/pictures";

/** jsdom can't decode or draw, so these stand in. How heavy a JPEG gets depends on its size, its quality and how busy the picture is. */
let busy = 0.1;
let drawn: { fill: string; width: number; height: number }[] = [];
const closed = vi.fn();
const decodes = (width: number, height: number) => vi.stubGlobal("createImageBitmap", async () => ({ width, height, close: closed }));

beforeEach(() => {
  busy = 0.1;
  drawn = [];
  closed.mockClear();
  vi.stubGlobal("OffscreenCanvas", class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() {
      const pen = { fillStyle: "", fillRect: () => {}, drawImage: () => void drawn.push({ fill: pen.fillStyle, width: this.width, height: this.height }) };
      return pen;
    }
    convertToBlob({ type, quality }: { type: string; quality: number }) {
      return Promise.resolve(new Blob([new Uint8Array(Math.ceil(this.width * this.height * quality * busy))], { type }));
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

const file = (name = "a.png") => new File(["pixels"], name);

test("a large picture is shrunk to the longest side, on white, as a JPEG", async () => {
  decodes(4000, 3000);
  const picture = await readPicture(file(), "a.png");
  expect(picture).toMatchObject({ width: LONGEST, height: 1176, tokens: pictureTokens(1568, 1176) });
  expect(picture.url).toMatch(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/);
  expect(drawn).toEqual([{ fill: "#fff", width: 1568, height: 1176 }]);
  expect(closed).toHaveBeenCalledOnce();
});

test("a small picture keeps its size, and a very narrow one keeps at least a pixel", async () => {
  decodes(300, 200);
  expect(await readPicture(file(), "a.png")).toMatchObject({ width: 300, height: 200, tokens: 80 });
  decodes(20_000, 3);
  expect(await readPicture(file(), "a.png")).toMatchObject({ width: 1568, height: 1 });
});

test("a busy picture loses quality first, then size, until it is small enough to keep", async () => {
  decodes(3000, 3000);
  busy = 0.25;
  expect(await readPicture(file(), "a.png")).toMatchObject({ width: 1568 });
  busy = 2;
  const picture = await readPicture(file(), "a.png");
  expect(picture.width).toBeLessThan(1000);
  expect(picture.url.length).toBeLessThan(600 * 1024);
});

test("what can't be opened says what to do", async () => {
  vi.stubGlobal("createImageBitmap", () => Promise.reject(new DOMException("", "InvalidStateError")));
  await expect(readPicture(file(), "a.png")).rejects.toThrow('"a.png" can\'t be opened as a picture. It may be damaged. Save it as a JPEG or PNG and try again.');
  await expect(readPicture(file(), "IMG_1.HEIC")).rejects.toThrow('Chrome can\'t open "IMG_1.HEIC". Export it as a JPEG and add that.');
  await expect(readPicture(new File(["\0\0\0\x18ftypheic\0\0\0\0"], "a.jpg"), "a.jpg")).rejects.toThrow('Chrome can\'t open "a.jpg". Export it as a JPEG and add that.');
  const gone = Object.assign(new Blob(["x"]), { slice: () => ({ text: () => Promise.reject(new DOMException("", "NotFoundError")) }) });
  await expect(readPicture(gone as unknown as Blob, "a.png")).rejects.toThrow('"a.png" couldn\'t be read. It may have been changed, moved or deleted.');
  const large = Object.defineProperty(new Blob(["x"]), "size", { value: 30 * 1024 * 1024 + 1 });
  await expect(readPicture(large, "a.png")).rejects.toThrow('"a.png" is too large. Pictures can be up to 30 MB.');
});

test("a drawing without a size gets one, and one with a size is left as it is", () => {
  const svg = (attributes: string) => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect/></svg>`;
  const sizeOf = (text: string) => {
    const root = new DOMParser().parseFromString(withSize(text), "image/svg+xml").documentElement;
    return [root.getAttribute("width"), root.getAttribute("height")];
  };
  for (const given of ['width="24" height="24"', 'width="10cm" height="4.5in" viewBox="0 0 9 9"']) expect(withSize(svg(given))).toBe(svg(given));
  expect(sizeOf(svg('viewBox="0 0 500 300"'))).toEqual(["500", "300"]);
  expect(sizeOf(svg('width="100%" height="auto" viewBox="0,0, 500 300"'))).toEqual(["500", "300"]);
  expect(sizeOf(svg('width="100%"'))).toEqual(["1024", "1024"]);
  expect(sizeOf(svg('viewBox="0 0 0 0"'))).toEqual(["1024", "1024"]);
  expect(() => withSize("<html></html>")).toThrow();
  expect(() => withSize("<svg xmlns='http://www.w3.org/2000/svg'><rect></svg>")).toThrow();
});

test("pictures are told by their name, in any case", () => {
  expect(["a.png", "B.JPG", "c.jpeg", "d.webp", "e.avif", "f.bmp", "g.svg", "h.gif"].every(isPicture)).toBe(true);
  expect(["a.md", "png", "a.png.md", "a.heic", "a.tiff"].some(isPicture)).toBe(false);
});

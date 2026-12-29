// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AddMenu } from "@/app/components/chat/AddMenu";
import { filesIn, linksFromFiles } from "@/lib/attach/dropped";
import { useFileDrop } from "@/lib/use-file-drop";

const file = (name: string, type = "", content: BlobPart = "x") => new File([content], name, { type });

/** What Chrome hands over in a drop or a paste. */
function transfer(files: (File | { folder: string })[], text: Record<string, string> = {}): DataTransfer {
  const items = files.map((f) => {
    const own = f instanceof File ? f : file(f.folder);
    return { kind: "file", getAsFile: () => own, webkitGetAsEntry: () => ({ isDirectory: !(f instanceof File) }), own };
  });
  return {
    items: [...Object.keys(text).map(() => ({ kind: "string", getAsFile: () => null })), ...items],
    files: items.map((i) => i.own),
    types: [...Object.keys(text), ...(files.length ? ["Files"] : [])],
    getData: (type: string) => text[type] ?? "",
    dropEffect: "none",
  } as unknown as DataTransfer;
}
const names = (files: File[]) => files.map((f) => f.name);
const linked = (files: File[]) => linksFromFiles(files).links.map((l) => (l.kind === "dropped" ? l.file.name : l.kind));

// ---- what is in a drop or a paste -------------------------------------------

test("a picture copied from a web page is a file, and copied text is not", () => {
  const picture = file("image.png", "image/png");
  expect(names(filesIn(transfer([picture], { "text/html": '<img src="https://example.com/a.png">' })))).toEqual(["image.png"]);
  expect(filesIn(transfer([picture], { "text/plain": "Total\t12", "text/html": "<table>" }))).toEqual([]);
  expect(names(filesIn(transfer([picture], { "text/plain": " \r\n" })))).toEqual(["image.png"]);
  expect(filesIn(transfer([], { "text/plain": "hello" }))).toEqual([]);
  expect(filesIn(null)).toEqual([]);
});

test("a copied file comes with its own name or address, which isn't text anyone wants", () => {
  const files = [file("Café.png".normalize("NFD"), "image/png"), file("b.pdf")];
  expect(filesIn(transfer(files, { "text/plain": "Café.png\r/Users/me/b.pdf" }))).toHaveLength(2);
  expect(filesIn(transfer([files[1]], { "text/plain": "https://a.example/x?1", "text/uri-list": "https://a.example/x?1" }))).toHaveLength(1);
  expect(filesIn(transfer([files[1]], { "text/plain": "https://a.example/x?1" }))).toEqual([]);
});

// ---- which files can be used ------------------------------------------------

test("pictures, PDFs and text files are taken, and so is what may be text", () => {
  const all = [file("a.png", "image/png"), file("B.PDF", "application/pdf"), file("c.csv", "application/vnd.ms-excel"), file("d.ts", "video/mp2t"), file("Makefile"), file("e.unknown")];
  expect(linksFromFiles(all).refused).toEqual([]);
  expect(linked(all)).toEqual(["a.png", "B.PDF", "c.csv", "d.ts", "Makefile", "e.unknown"]);
  const ids = linksFromFiles(all).links.map((l) => l.kind === "dropped" && l.id);
  expect(new Set(ids).size).toBe(6);
});

test("a file known only by its type gets a name that fits it, with the same contents", async () => {
  expect(linked([file("photo.jfif", "image/jpeg"), file("download", "application/pdf"), file("picture", "image/webp")])).toEqual(["photo.jpg", "download.pdf", "picture.jpg"]);
  const [link] = linksFromFiles([file("photo.jfif", "image/jpeg", "pixels")]).links;
  expect(link.kind === "dropped" && [link.file.type, await link.file.text()]).toEqual(["image/jpeg", "pixels"]);
});

test("each file that can't be used gets one plain sentence", () => {
  const large = Object.defineProperty(file("big.txt"), "size", { value: 3 * 1024 * 1024 });
  const [folder] = filesIn(transfer([{ folder: "Holiday" }]));
  expect(linksFromFiles([folder, file("none.txt", "", ""), file("IMG.heic"), file("scan.tiff", "image/tiff"), file("plan.docx"), file("song.mp3", "audio/mpeg"), file("clip", "video/mp4"), large])).toEqual({
    links: [],
    refused: [
      '"Holiday" is a folder. Add the files in it instead.',
      '"none.txt" is empty.',
      'Chrome can\'t open "IMG.heic". Export it as a JPEG and add that.',
      'Chrome can\'t open "scan.tiff". Export it as a JPEG and add that.',
      '"plan.docx" can\'t be read here. Save it as a PDF and add that.',
      '"song.mp3" can\'t be added. Only pictures, PDFs and text files can.',
      '"clip" can\'t be added. Only pictures, PDFs and text files can.',
      '"big.txt" is too large. Text files can be up to 2 MB.',
    ],
  });
});

test("ten files at once, and the rest are counted in one sentence", () => {
  const { links, refused } = linksFromFiles(Array.from({ length: 14 }, (_, i) => file(`${i}.png`)));
  expect(links).toHaveLength(10);
  expect(refused).toEqual(["You can add 10 files at once. The other 4 were left out."]);
});

// ---- dropping and choosing --------------------------------------------------

let root: Root;
let onFiles = vi.fn<(files: File[]) => void>();
let over: boolean[] = [];
function Page({ enabled = true }: { enabled?: boolean }) {
  over.push(useFileDrop(onFiles, enabled));
  return <AddMenu disabled={false} onSign={() => {}} onFiles={onFiles} />;
}
const render = (page: React.ReactNode) => act(async () => root.render(page));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onFiles = vi.fn();
  over = [];
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await render(<Page />);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function drag(type: string, dataTransfer: DataTransfer | null = null, more: { relatedTarget?: Element } = {}, on: Element = document.body) {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer });
  Object.defineProperty(event, "relatedTarget", { value: more.relatedTarget ?? null });
  await act(async () => void on.dispatchEvent(event));
  return event;
}

test("files dropped anywhere are taken, and Chrome doesn't open them", async () => {
  const data = transfer([file("a.png")]);
  expect((await drag("dragenter", data)).defaultPrevented).toBe(true);
  expect((await drag("dragover", data)).defaultPrevented).toBe(true);
  expect(data.dropEffect).toBe("copy");
  expect(over.at(-1)).toBe(true);
  expect((await drag("drop", data)).defaultPrevented).toBe(true);
  expect(over.at(-1)).toBe(false);
  expect(onFiles.mock.calls.map(([files]) => names(files))).toEqual([["a.png"]]);
});

test("moving over things in the page doesn't flicker, and leaving the window ends it", async () => {
  const data = transfer([file("a.png")]);
  const button = document.querySelector("button")!;
  await drag("dragenter", data);
  const from = over.length;
  await drag("dragenter", data, {}, button);
  await drag("dragleave", data, { relatedTarget: button });
  await drag("dragover", data, {}, button);
  expect(over.slice(from).every(Boolean)).toBe(true);
  await drag("dragleave", data);
  expect(over.at(-1)).toBe(false);
  // a drag that ends without a word
  await drag("dragenter", data);
  expect(over.at(-1)).toBe(true);
  await drag("pointermove");
  expect(over.at(-1)).toBe(false);
});

test("dragged text, and pictures dragged from the page itself, are left alone", async () => {
  expect((await drag("dragover", transfer([], { "text/plain": "hello" }))).defaultPrevented).toBe(false);
  expect((await drag("drop", transfer([], { "text/plain": "hello" }))).defaultPrevented).toBe(false);
  const own = transfer([file("logo.png")], { "text/uri-list": "x" });
  await drag("dragstart", own);
  expect((await drag("dragover", own)).defaultPrevented).toBe(false);
  await drag("drop", own);
  await drag("dragend", own);
  expect(onFiles).not.toHaveBeenCalled();
  expect(over.at(-1)).toBe(false);
  await drag("drop", transfer([file("a.png")]));
  expect(onFiles).toHaveBeenCalledOnce();
});

test("nothing is taken while it is turned off", async () => {
  await drag("dragenter", transfer([file("a.png")]));
  await render(<Page enabled={false} />);
  expect(over.at(-1)).toBe(false);
  expect((await drag("dragover", transfer([file("a.png")]))).defaultPrevented).toBe(false);
  await drag("drop", transfer([file("a.png")]));
  expect(onFiles).not.toHaveBeenCalled();
});

test("the button opens the browser's file picker, and the same file can be chosen twice", async () => {
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  expect(input.multiple).toBe(true);
  expect(input.accept).toContain("application/pdf");
  const opened = vi.spyOn(input, "click").mockImplementation(() => {});
  const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent!.startsWith(text))!;
  await act(async () => button("Add").click());
  await act(async () => button("Files from this computer").click());
  expect(opened).toHaveBeenCalledOnce();

  let value = "";
  let chosen: File[] = [];
  Object.defineProperty(input, "files", { get: () => chosen });
  Object.defineProperty(input, "value", { get: () => value, set: (v) => ((value = v), v || (chosen = [])) });
  const choose = async () => {
    [value, chosen] = ["C:\\fakepath\\a.png", [file("a.png")]];
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  await choose();
  expect(value).toBe("");
  await choose();
  expect(onFiles.mock.calls.map(([files]) => names(files))).toEqual([["a.png"], ["a.png"]]);
});

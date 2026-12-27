/** Files from outside the vault: which ones can go with a question. */

import { isPdf } from "./documents";
import { tooLarge, type FileKind } from "./limits";
import { foreignPicture, isForeignPicture, isPicture } from "./pictures";
import type { Link } from "./types";

/** At most this many pictures go with one question. */
export const MOST_PICTURES = 8;

/** At most this many files are taken at once. */
export const MOST_FILES = 10;

const TEXT = [
  "txt", "text", "md", "markdown", "csv", "tsv", "json", "jsonl", "yaml", "yml", "toml", "ini", "cfg", "conf", "xml", "html", "htm", "css", "scss",
  "log", "diff", "patch", "tex", "bib", "org", "rst", "adoc", "srt", "vtt", "ics", "vcf", "eml", "sql", "graphql", "proto", "canvas",
  "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte", "py", "ipynb", "rb", "php", "java", "kt", "swift", "go", "rs", "c", "h", "cpp", "hpp", "cc", "cs",
  "m", "lua", "pl", "r", "jl", "dart", "scala", "ex", "exs", "clj", "hs", "sh", "bash", "zsh", "fish", "ps1", "bat",
];
const isText = (name: string) => TEXT.includes(/\.([^./]+)$/.exec(name)?.[1].toLowerCase() ?? "");

/** What Chrome's file picker offers. */
export const ACCEPTED = ["image/*", "application/pdf", "text/*", ...TEXT.map((ext) => `.${ext}`)].join(",");

const OFFICE = /\.(?:docx?|dotx?|xls[xmb]?|pptx?|pages|numbers|key|od[tsp]|rtf|epub|mobi)$/i;
const OTHER = /\.(?:zip|gz|tgz|7z|rar|tar|dmg|pkg|iso|exe|msi|app|apk|mp3|m4a|aac|wav|flac|ogg|mp4|m4v|mov|avi|mkv|webm|ttf|otf|woff2?|sqlite|db|psd|ai|fig|sketch)$/i;

/** Folders look like files in a drop, and can only be told apart while it happens. */
const folders = new WeakSet<File>();

/** The files in a drop or a paste, without the text copies that come with them. */
export function filesIn(data: DataTransfer | null): File[] {
  if (!data) return [];
  const fromItems = [...(data.items ?? [])].flatMap((item) => {
    const file = item.kind === "file" ? item.getAsFile() : null;
    if (file && item.webkitGetAsEntry?.()?.isDirectory) folders.add(file);
    return file ? [file] : [];
  });
  const files = fromItems.length ? fromItems : [...data.files];
  return files.length && isRealText(data, files) ? [] : files;
}

/**
 * Word and Excel put a picture of the text next to the text, and the text is
 * what's wanted. But a copied file comes with its name, and a dragged picture
 * with its address, and there the file is.
 */
function isRealText(data: DataTransfer, files: File[]): boolean {
  const text = data.getData("text/plain").trim();
  if (!text || text === data.getData("text/uri-list").trim()) return false;
  const names = new Set(files.map((f) => f.name.normalize()));
  return !text.split(/[\r\n]+/).every((line) => names.has(line.slice(line.lastIndexOf("/") + 1).normalize()));
}

/** One link per file that can be used, and a sentence for the person about each one that can't. */
export function linksFromFiles(files: File[]): { links: Link[]; refused: string[] } {
  const links: Link[] = [];
  const refused: string[] = [];
  for (const file of files.slice(0, MOST_FILES)) {
    const kind = kindOf(file);
    const problem = whyNot(file, kind);
    if (problem) refused.push(problem);
    else links.push({ kind: "dropped", id: crypto.randomUUID(), file: named(file, kind) });
  }
  if (files.length > MOST_FILES) refused.push(`You can add ${MOST_FILES} files at once. The other ${files.length - MOST_FILES} were left out.`);
  return { links, refused };
}

/** The name decides first: Chrome takes a .ts file for a video. What isn't known may turn out to be text. */
function kindOf({ name, type }: File): FileKind | null {
  if (isPicture(name)) return "picture";
  if (isPdf(name)) return "pdf";
  if (isText(name)) return "text";
  if (type.startsWith("image/")) return "picture";
  if (type === "application/pdf") return "pdf";
  return OTHER.test(name) || /^(?:audio|video|font)\//.test(type) ? null : "text";
}

function whyNot(file: File, kind: FileKind | null): string | null {
  const { name, size, type } = file;
  if (folders.has(file)) return `"${name}" is a folder. Add the files in it instead.`;
  if (!size) return `"${name}" is empty.`;
  if (isForeignPicture(name) || /^image\/(?:hei[cf]|tiff)/.test(type)) return foreignPicture(name);
  if (OFFICE.test(name)) return `"${name}" can't be read here. Save it as a PDF and add that.`;
  if (!kind) return `"${name}" can't be added. Only pictures, PDFs and text files can.`;
  return tooLarge(size, name, kind);
}

/** Everything after this goes by the name, so a file known only by its type gets one that fits. */
function named(file: File, kind: FileKind | null): File {
  const fits = kind === "picture" ? isPicture(file.name) : kind === "pdf" ? isPdf(file.name) : true;
  if (fits) return file;
  const name = `${file.name.replace(/\.[^.]*$/, "")}.${kind === "pdf" ? "pdf" : "jpg"}`;
  return new File([file], name, { type: file.type, lastModified: file.lastModified });
}

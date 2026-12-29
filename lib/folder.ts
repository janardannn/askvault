/**
 * The notes folder, whichever way a browser gives it: as a handle that can be
 * kept (Chrome and Edge), or as the list of files that an upload field or a drop
 * holds. `asHandle` makes both look alike, so nothing else has to know.
 */

import { isPdf } from "./attach/documents";
import { isPicture } from "./attach/pictures";
import { isLeftOut, isMarkdown } from "./vault-browser";

export type FolderSource =
  | { kind: "handle"; handle: FileSystemDirectoryHandle }
  /** Paths are below the folder. What was added, renamed or deleted since it was chosen isn't in the list. */
  | { kind: "files"; name: string; files: { path: string; file: File }[]; /** When it was chosen. */ at?: number };

export const canKeepFolder = (): boolean => "showDirectoryPicker" in globalThis;

export const folderName = (source: FolderSource): string => (source.kind === "handle" ? source.handle.name : source.name);

/** A list has everything in the folder, down to Obsidian's own files and films. Most of it is never needed. */
const isUseful = (path: string) => !isLeftOut(path, []) && (isMarkdown(path) || isPicture(path) || isPdf(path));

/** For `<input webkitdirectory>`, whose paths start with the name of the folder. */
export function fromInput(files: FileList): FolderSource {
  const all = Array.from(files);
  const below = (file: File) => file.webkitRelativePath.split("/").slice(1).join("/");
  return {
    kind: "files",
    name: all[0]?.webkitRelativePath.split("/")[0] ?? "",
    at: Date.now(),
    files: all.map((file) => ({ path: below(file), file })).filter(({ path }) => isUseful(path)),
  };
}

/** The first folder among what was dropped, or null. Must be called while the event is still going on. */
export async function fromDrop(items: DataTransferItemList): Promise<FolderSource | null> {
  // the list is empty as soon as the event is over, so everything is taken out before the first wait
  const taken = Array.from(items)
    .filter((item) => item.kind === "file")
    .map((item) => ({
      entry: item.webkitGetAsEntry(),
      handle: (item as { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.().catch(() => null),
    }));
  for (const { entry, handle } of taken) {
    const kept = await handle;
    if (kept?.kind === "directory") return { kind: "handle", handle: kept as FileSystemDirectoryHandle };
    if (entry?.isDirectory) return { kind: "files", name: entry.name, at: Date.now(), files: await filesIn(entry as FileSystemDirectoryEntry) };
  }
  return null;
}

async function filesIn(top: FileSystemDirectoryEntry): Promise<{ path: string; file: File }[]> {
  const found: { path: string; file: File }[] = [];
  const walk = async (dir: FileSystemDirectoryEntry, prefix: string): Promise<void> => {
    await Promise.all(
      (await entriesOf(dir)).map(async (entry) => {
        const path = prefix + entry.name;
        if (entry.isDirectory) return isLeftOut(path, []) ? undefined : walk(entry as FileSystemDirectoryEntry, `${path}/`);
        if (!isUseful(path)) return;
        const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)).catch((err: Error) => {
          if (err.name === "NotFoundError") return null; // a link that leads nowhere, or deleted a moment ago
          throw err;
        });
        if (file) found.push({ path, file });
      }),
    );
  };
  try {
    await walk(top, "");
  } catch (err) {
    // half a folder would look as if the other notes were deleted
    throw new Error(`The folder "${top.name}" couldn't be read to the end (${(err as Error)?.message || err}). Try again.`);
  }
  return found;
}

/** Browsers give at most 100 at a time, and nothing once there are no more. */
async function entriesOf(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!some.length) return all;
    all.push(...some);
  }
}

// ---- a list of files as a handle ----------------------------------------------

const chosen = new WeakSet<object>();

/**
 * Whether this folder is only a list from the moment it was chosen. A file that
 * changed since then has its new text in Firefox, with the old date and size.
 * Other browsers don't give it any more.
 */
export const isChosen = (root: FileSystemDirectoryHandle): boolean => chosen.has(root);

/** Reads like the handle Chrome gives. Everything that would write is refused. */
export function asHandle(source: FolderSource): FileSystemDirectoryHandle {
  if (source.kind === "handle") return source.handle;
  const top: Tree = new Map();
  for (const { path, file } of source.files) {
    const parts = path.split("/");
    const name = parts.pop()!;
    let dir = top;
    for (const part of parts) {
      let next = dir.get(part);
      if (!(next instanceof Map)) dir.set(part, (next = new Map()));
      dir = next;
    }
    dir.set(name, file);
  }
  const root = folder(source.name, top) as unknown as FileSystemDirectoryHandle;
  chosen.add(root);
  return root;
}

type Tree = Map<string, Tree | File>;

const refuse = (name: string, message: string) => new DOMException(message, name);
const readOnly = () => refuse("NoModificationAllowedError", "askvault only reads your notes.");
const isName = (name: string) => name !== "" && name !== "." && name !== ".." && !/[/\\]/.test(name);

const permission = {
  queryPermission: async (how?: { mode?: string }) => (how?.mode === "readwrite" ? "denied" : "granted"),
  requestPermission: async (how?: { mode?: string }) => (how?.mode === "readwrite" ? "denied" : "granted"),
};
const holds = new WeakMap<object, Tree | File>();
const isSame = (node: Tree | File) => async (other: object) => holds.get(other) === node;

function folder(name: string, tree: Tree): object {
  const child = (part: string) => {
    const node = tree.get(part)!;
    return node instanceof Map ? folder(part, node) : single(part, node);
  };
  const get = async (part: string, wantsFolder: boolean, create?: boolean) => {
    if (!isName(part)) throw new TypeError("Name is not allowed.");
    const node = tree.get(part);
    if (!node) throw create ? readOnly() : refuse("NotFoundError", `There is no "${part}" in this folder.`);
    if (node instanceof Map !== wantsFolder) throw refuse("TypeMismatchError", `"${part}" is ${wantsFolder ? "a file" : "a folder"}.`);
    return child(part);
  };
  async function* entries() {
    for (const part of tree.keys()) yield [part, child(part)] as const;
  }
  const handle = {
    kind: "directory",
    name,
    entries,
    [Symbol.asyncIterator]: entries,
    async *keys() {
      yield* tree.keys();
    },
    async *values() {
      for (const part of tree.keys()) yield child(part);
    },
    getDirectoryHandle: (part: string, opts?: { create?: boolean }) => get(part, true, opts?.create),
    getFileHandle: (part: string, opts?: { create?: boolean }) => get(part, false, opts?.create),
    async removeEntry() {
      throw readOnly();
    },
    async resolve(other: object): Promise<string[] | null> {
      const wanted = holds.get(other);
      const look = (dir: Tree): string[] | null => {
        if (dir === wanted) return [];
        for (const [part, node] of dir) {
          const below = node === wanted ? [] : node instanceof Map ? look(node) : null;
          if (below) return [part, ...below];
        }
        return null;
      };
      return look(tree);
    },
    isSameEntry: isSame(tree),
    ...permission,
  };
  holds.set(handle, tree);
  return handle;
}

function single(name: string, file: File): object {
  const handle = {
    kind: "file",
    name,
    getFile: async () => file,
    async createWritable() {
      throw readOnly();
    },
    isSameEntry: isSame(file),
    ...permission,
  };
  holds.set(handle, file);
  return handle;
}

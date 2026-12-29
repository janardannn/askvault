/** Pictures and PDFs in the vault. Like everything that touches the vault, this only reads. */

import { isPdf } from "./attach/documents";
import { isPicture } from "./attach/pictures";
import { CHOOSE_AGAIN, LOST_ACCESS } from "./engine/errors";
import { isChosen } from "./folder";
import { canStillRead, isLeftOut } from "./vault-browser";

export interface VaultFile {
  path: string;
  kind: "picture" | "pdf";
}

export interface VaultFiles {
  /** Every picture and PDF outside the left-out folders, A to Z. Looked up once, and again after `refresh`. */
  list(): Promise<VaultFile[]>;
  /** The file a note means by `![[name]]` or `![](path)`, the way Obsidian looks for it, or null. */
  find(target: string, fromNote?: string): Promise<VaultFile | null>;
  /** Throws an error written for the person when it is gone or in a left-out folder. */
  open(path: string): Promise<File>;
  refresh(): void;
}

interface Found extends VaultFile {
  handle: FileSystemFileHandle;
  key: string;
}

interface Look {
  files: Found[];
  /** Folders the browser couldn't read. One of them doesn't hide the files in all others. */
  unread: string[];
}

const MAX_AGE = 60_000;

/** The same for two spellings of one name: macOS treats upper case and stored accents alike. */
const keyOf = (path: string) => path.normalize("NFC").toLowerCase();
const kindOf = (path: string) => (isPicture(path) ? "picture" : isPdf(path) ? "pdf" : null);

/** `getRoot` is asked on every walk, because the folder can be chosen again. Call `refresh` when it was. */
export function createVaultFiles(getRoot: FileSystemDirectoryHandle | (() => FileSystemDirectoryHandle), getExcluded: () => string[]): VaultFiles {
  const root = () => (typeof getRoot === "function" ? getRoot() : getRoot);
  let last: { look: Promise<Look>; excluded: string; doneAt: number } | null = null;

  /** One walk for everyone who asks while it is recent. A folder that is no longer left out needs a new one. */
  const walked = (): Promise<Look> => {
    const excluded = JSON.stringify(getExcluded());
    if (last && last.excluded === excluded && Date.now() - last.doneAt < MAX_AGE) return last.look;
    const mine = { look: lookAround(root(), getExcluded()), excluded, doneAt: Infinity };
    last = mine;
    mine.look.then(
      () => void (mine.doneAt = Date.now()),
      () => void (last === mine && (last = null)),
    );
    return mine.look;
  };

  /** Asked again after every wait, since a folder can be left out at any moment. */
  const allowed = async (): Promise<Look> => {
    const { files, unread } = await walked();
    const excluded = getExcluded();
    return { files: files.filter((f) => !isLeftOut(f.path, excluded)), unread: unread.filter((f) => !isLeftOut(f, excluded)) };
  };

  return {
    async list() {
      return (await allowed()).files.map(plain);
    },

    async find(target, fromNote = "") {
      const names = namesIn(target);
      if (!names.length) return null;
      const { files, unread } = await allowed();
      for (const name of names) {
        const found = lookUp(files, name, fromNote);
        if (found) return plain(found);
      }
      if (unread.length) throw new Error(`"${names[0]}" wasn't found. It may be in "${unread[0]}", which couldn't be read. ${CHECK_FOLDER}`);
      return null;
    },

    async open(path) {
      const asked = path.replace(/^\/+/, "");
      if (!asked || asked.split("/").some((p) => !p || p === "." || p === "..")) throw new Error(`"${path}" isn't a path inside your vault.`);
      if (!kindOf(asked)) throw new Error(`"${asked}" isn't a picture or a PDF.`);
      if (isLeftOut(asked, getExcluded())) throw new Error(leftOut(asked));
      // only what the walk came across can be opened, so no other spelling of a path gets past it
      const { files, unread } = await allowed();
      const found = byPath(files, asked);
      const closed = unread.find((folder) => keyOf(asked).startsWith(`${keyOf(folder)}/`));
      if (!found && closed) throw new Error(`"${asked}" can't be opened, because the folder "${closed}" couldn't be read. ${CHECK_FOLDER}`);
      if (!found) throw new Error(missing(asked));
      const file = await found.handle.getFile().catch((err) => {
        last = null;
        const { name } = err as Error;
        if (name === "NotAllowedError") throw new Error(LOST_ACCESS);
        if (name === "NotFoundError" || name === "TypeMismatchError") throw new Error(missing(asked));
        throw new Error(`"${asked}" couldn't be read. Check that it opens in another app, then try again.`);
      });
      if (isChosen(root()) && !(await isReadable(file))) throw new Error(`"${asked}" has changed since you chose the folder. ${CHOOSE_AGAIN}`);
      if (isLeftOut(found.path, getExcluded())) throw new Error(leftOut(asked));
      return file;
    },

    refresh() {
      last = null;
    },
  };
}

const CHECK_FOLDER = "Check that the folder opens on your computer, then try again.";
const isReadable = (file: File) =>
  file.slice(0, 1).arrayBuffer().then(
    () => true,
    () => false,
  );
const missing = (path: string) => `There is no file at "${path}". It may have been moved or deleted.`;
const leftOut = (path: string) => `"${path}" is in a folder that is left out of askvault.`;
const plain = ({ path, kind }: Found): VaultFile => ({ path, kind });

async function lookAround(root: FileSystemDirectoryHandle, excluded: string[]): Promise<Look> {
  const files: Found[] = [];
  const unread: string[] = [];
  const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
    // @ts-expect-error - async iteration isn't in TS's DOM types yet
    for await (const [name, handle] of dir.entries()) {
      const path = prefix + name;
      // like Obsidian, which doesn't show anything whose name starts with a dot
      if (name.startsWith(".") || isLeftOut(path, excluded)) continue;
      const kind = kindOf(name);
      if (handle.kind === "directory") await walk(handle, `${path}/`).catch(() => void unread.push(path));
      else if (kind) files.push({ path, kind, handle, key: keyOf(path) });
    }
  };
  try {
    await walk(root, "");
  } catch {
    throw new Error(LOST_ACCESS);
  }
  // every folder fails at once when access is lost halfway, and that isn't an empty vault
  if (unread.length && !(await canStillRead(root))) throw new Error(LOST_ACCESS);
  const { compare } = new Intl.Collator(undefined, { numeric: true });
  return { files: files.sort((a, b) => compare(a.path, b.path)), unread };
}

/** What a link may mean: as written, then without "|300" or "#page=3", then with "%20" as a space. */
function namesIn(target: string): string[] {
  if (/^(?:[a-z][a-z\d+.-]*:)?\/\/|^(?:data|blob):/i.test(target.trim())) return [];
  const bare = target.replace(/[|#][^]*$/, "");
  return [...new Set([target, bare, decoded(bare)].map((name) => name.trim()))].filter(kindOf);
}

function decoded(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name; // "100% done.png"
  }
}

function lookUp(files: Found[], name: string, fromNote: string): Found | undefined {
  const folder = fromNote.split("/").slice(0, -1);
  const relative = /^\.\.?\//.test(name);
  const exact = (relative ? undefined : byPath(files, joined([], name))) ?? (name.startsWith("/") ? undefined : byPath(files, joined(folder, name)));
  if (exact || relative || name.startsWith("/")) return exact;
  const end = `/${keyOf(name)}`;
  return files
    .filter((f) => `/${f.key}`.endsWith(end))
    .map((file) => ({ file, steps: stepsBetween(folder, file.path.split("/").slice(0, -1)) }))
    .sort((a, b) => a.steps - b.steps || a.file.path.length - b.file.path.length)[0]?.file;
}

function byPath(files: Found[], path: string | null): Found | undefined {
  if (path === null) return undefined;
  const key = keyOf(path);
  // on some computers "a.png" and "A.png" are two files
  return files.find((f) => f.path === path) ?? files.find((f) => f.key === key);
}

/** The path from the top of the vault, or null when it leads out of it. */
function joined(folder: string[], name: string): string | null {
  const path = [...folder];
  for (const part of name.split("/")) {
    if (part === "..") {
      if (path.pop() === undefined) return null;
    } else if (part && part !== ".") path.push(part);
  }
  return path.join("/");
}

/** How many folders up and down it is from one to the other. */
function stepsBetween(from: string[], to: string[]): number {
  let shared = 0;
  while (shared < Math.min(from.length, to.length) && keyOf(from[shared]) === keyOf(to[shared])) shared++;
  return from.length + to.length - 2 * shared;
}

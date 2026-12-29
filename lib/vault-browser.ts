/**
 * Reading the vault through the folder the user picked.
 *
 * SAFETY: this only ever reads. The handle is opened with `mode: "read"`, and
 * nothing here creates, writes, renames or deletes. The browser also limits it
 * to the chosen folder, so nothing outside it can be reached.
 */

/** Folders like ".obsidian", ".trash" and ".git", which Obsidian doesn't show either. ".." is no name but a way out, and after a space it is a sentence. */
const isHidden = (name: string) => /^\.(?!\.$)\S/.test(name) || same(name) === "node_modules";

export interface NoteFile {
  path: string; // relative to the vault
  handle: FileSystemFileHandle;
}

/** Shapes of tool results in chats saved before the search index existed. */
export interface SearchHit {
  path: string;
  matches: { line: number; text: string }[];
}
export interface NoteContent {
  path: string;
  content: string;
  truncated: boolean;
  modifiedAt: string;
}

export const isMarkdown = (path: string) => /\.md$/i.test(path);

// macOS opens "private" when the folder is "Private", so case can't matter here
const same = (s: string) => s.normalize("NFC").toLowerCase();
export const isSameName = (a: string, b: string) => same(a) === same(b);

/** True for everything hidden, such as Obsidian's own folders, and for folders the user left out. */
export function isLeftOut(path: string, excluded: string[]): boolean {
  if (path.split("/").some(isHidden)) return true;
  return excluded.some((folder) => {
    const start = same(folder).replace(/^\/+|\/+$/g, "");
    return start !== "" && (same(path) === start || same(path).startsWith(start + "/"));
  });
}

/** Every Markdown note. Any folder that can't be read fails the whole walk. */
export async function walkNotes(root: FileSystemDirectoryHandle, excluded: string[]): Promise<NoteFile[]> {
  const found: NoteFile[] = [];
  const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
    // @ts-expect-error - async iteration isn't in TS's DOM types yet
    for await (const [name, handle] of dir.entries()) {
      const path = prefix + name;
      if (isLeftOut(path, excluded)) continue;
      if (handle.kind === "directory") await walk(handle, path + "/");
      else if (isMarkdown(name)) found.push({ path, handle });
    }
  };
  await walk(root, "");
  return found;
}

/** Tells one unreadable note apart from losing the whole folder. */
export async function canStillRead(root: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    // @ts-expect-error - async iteration isn't in TS's DOM types yet
    await root.entries().next();
    return true;
  } catch {
    return false;
  }
}

/** Whether the vault has this folder. Yes when that can't be told. */
export async function mayHaveFolder(root: FileSystemDirectoryHandle, folder: string): Promise<boolean> {
  let dir = root;
  try {
    for (const part of same(folder).split("/").filter(Boolean)) {
      let next: FileSystemDirectoryHandle | null = null;
      // @ts-expect-error - async iteration isn't in TS's DOM types yet
      for await (const [name, handle] of dir.entries()) if (handle.kind === "directory" && same(name) === part) next = handle;
      if (!next) return false;
      dir = next;
    }
    return true;
  } catch {
    return true;
  }
}

/** The path must already be checked: no "..", and not in a folder that was left out. */
export async function openNote(root: FileSystemDirectoryHandle, path: string): Promise<File> {
  const parts = path.split("/");
  const name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(name)).getFile();
}

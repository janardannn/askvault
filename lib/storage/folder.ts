/**
 * A copy of chats, reports and prompts as plain files, in a folder the user picked. This
 * is the only code in askvault that writes files, and it never gets the vault.
 */

import { exportMarkdown } from "../analysis/export";
import type { Report } from "../analysis/types";
import type { Deletion } from "../db";
import { canStillRead } from "../vault-browser";
import { deletion, isSound, PROMPTS_ID, toRecord } from "./records";
import { compare, isPrompts, keyOf, type Mirror, type SyncRecord } from "./sync";

const DELETIONS = "deletions.json";
const PROMPTS = "prompts.json";
const FOLDERS = { chat: "chats", report: "reports" } as const;
const JSON_FILE = /^([A-Za-z0-9_-]{1,64})\.json$/;
const OUR_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PAGE_FILE = /^[^/\\]+\.md$/;

type Kind = keyof typeof FOLDERS;

/** Why a folder can't be used for data, or null when it can. */
export async function vaultOverlap(
  vault: FileSystemDirectoryHandle,
  folder: FileSystemDirectoryHandle,
): Promise<string | null> {
  const why = (await folder.isSameEntry(vault))
    ? "This is your vault."
    : (await vault.resolve(folder))
      ? "This folder is inside your vault."
      : (await folder.resolve(vault))
        ? "This folder contains your vault."
        : null;
  return why && `${why} askvault never writes there, so choose a different folder.`;
}

/** Once `signal` is aborted, no other file is read or written. */
export function folderMirror(root: FileSystemDirectoryHandle, signal: AbortSignal): Mirror {
  const pages = new Map<string, string>(); // the readable file of each report, by its id
  // unchanged files aren't read again
  const seen = new Map<string, { modified: number; size: number; record: SyncRecord | null; page?: string }>();
  let deletions = new Map<string, Deletion>();
  let leftovers: SyncRecord[] = []; // files of things that were deleted since

  async function readFiles(kind: Kind, records: Map<string, SyncRecord>, unreadable: string[]) {
    const folder = await subfolder(root, FOLDERS[kind]);
    if (!folder) return;
    for await (const [name, handle] of entriesOf(folder)) {
      const id = JSON_FILE.exec(name)?.[1];
      if (!id || handle.kind !== "file") continue;
      signal.throwIfAborted();
      const key = keyOf({ kind, id });
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        let known = seen.get(key);
        if (!known || known.modified !== file.lastModified || known.size !== file.size) {
          known = { modified: file.lastModified, size: file.size, ...parse(kind, id, await file.text()) };
          seen.set(key, known);
        }
        if (known.page) pages.set(id, known.page);
        if (known.record) records.set(key, known.record);
        // anything else with such a name is most likely someone's own file
        else if (OUR_ID.test(id)) unreadable.push(key);
      } catch (err) {
        // a file that is only online, or was just deleted, says nothing about the others
        if (!(await canStillRead(root))) throw err;
        unreadable.push(key);
      }
    }
  }

  async function readPrompts(records: Map<string, SyncRecord>, unreadable: string[]) {
    const name = { kind: "preferences", id: PROMPTS_ID } as const;
    try {
      const text = await readFile(root, PROMPTS);
      if (text === null) return;
      const data = JSON.parse(text);
      const record: SyncRecord = { ...name, at: data?.at, data };
      if (isSound(record)) records.set(keyOf(name), record);
      else unreadable.push(keyOf(name));
    } catch (err) {
      if (!(err instanceof SyntaxError) && !(await canStillRead(root))) throw err;
      unreadable.push(keyOf(name));
    }
  }

  async function save(record: SyncRecord) {
    if (isPrompts(record)) return writeFile(root, PROMPTS, JSON.stringify(record.data, null, 2));
    return saveItem(record as SyncRecord & { kind: Kind });
  }

  async function saveItem(record: SyncRecord & { kind: Kind }) {
    const folder = await root.getDirectoryHandle(FOLDERS[record.kind], { create: true });
    const page = record.kind === "report" && (await savePage(folder, record.data as Report));
    const data = page ? { ...(record.data as Report), markdownFile: page } : record.data;
    // last, so a report that was only half saved is saved again
    await writeFile(folder, `${record.id}.json`, JSON.stringify(data, null, 2));
    seen.delete(keyOf(record));
  }

  /** Saves a report as a page other apps can show. Resolves with its file name. */
  async function savePage(folder: FileSystemDirectoryHandle, report: Report): Promise<string | null> {
    const name = report.markdown ? await freeName(folder, report) : null;
    // the old page goes first: with other capitals it is the same file on most disks
    if (pages.get(report.id) !== name) await removePage(folder, report.id);
    if (!name) return null;
    await writeFile(folder, name, `${markFor(report.id)}\n${exportMarkdown(report)}`);
    pages.set(report.id, name);
    return name;
  }

  async function freeName(folder: FileSystemDirectoryHandle, { id, title }: Report): Promise<string> {
    const others = new Set([...pages].flatMap(([other, name]) => (other === id ? [] : onDisk(name))));
    const find = async (base: string) => {
      for (let n = 1; ; n++) {
        const name = n === 1 ? `${base}.md` : `${base} (${n}).md`;
        if (others.has(onDisk(name))) continue;
        const existing = await readFile(folder, name);
        if (existing === null || existing.startsWith(markFor(id))) return name;
      }
    };
    try {
      return await find(fileNameFor(title));
    } catch (err) {
      // Chrome refuses a few names of its own
      if (!(err instanceof TypeError)) throw err;
      return find(`Report ${id.slice(0, 8)}`);
    }
  }

  async function removePage(folder: FileSystemDirectoryHandle, id: string) {
    const name = pages.get(id);
    if (name && (await readFile(folder, name))?.startsWith(markFor(id))) await folder.removeEntry(name);
    pages.delete(id);
  }

  async function remove({ kind, id }: Pick<SyncRecord, "kind" | "id">) {
    const folder = await subfolder(root, FOLDERS[kind as Kind]);
    if (!folder) return;
    if (kind === "report") await removePage(folder, id);
    await folder.removeEntry(`${id}.json`).catch(unlessMissing);
    seen.delete(keyOf({ kind, id }));
  }

  return {
    holds: (record) => record.kind !== "preferences" || isPrompts(record),

    async read() {
      // a folder that is gone must not look like an empty one
      await entriesOf(root)[Symbol.asyncIterator]().next();
      pages.clear();
      const files = new Map<string, SyncRecord>();
      const unreadable: string[] = [];
      await readFiles("chat", files, unreadable);
      await readFiles("report", files, unreadable);
      await readPrompts(files, unreadable);
      deletions = new Map((await readDeletions(root)).map((d) => [keyOf(d), d]));

      leftovers = [];
      const records = new Map(files);
      for (const [key, d] of deletions) {
        const gone: SyncRecord = { ...d, data: null };
        const file = files.get(key);
        if (file && compare(file, gone) > 0) continue;
        if (file) leftovers.push(file);
        records.set(key, gone);
      }
      return { records: [...records.values()], unreadable };
    },

    async write(records) {
      const failed: string[] = [];
      const attempt = async (key: string, work: () => Promise<void>) => {
        signal.throwIfAborted();
        try {
          await work();
        } catch (err) {
          if (isFolderProblem(err)) throw err;
          failed.push(key);
        }
      };
      let changed = false;
      for (const record of records) {
        if (record.data !== null) continue;
        deletions.set(keyOf(record), { kind: record.kind as Kind, id: record.id, at: record.at });
        changed = true;
      }
      signal.throwIfAborted();
      // written before the files go, so stopping halfway can't bring anything back
      if (changed) await writeFile(root, DELETIONS, JSON.stringify([...deletions.values()], null, 2));
      for (const record of records)
        await attempt(keyOf(record), () => (record.data === null ? remove(record) : save(record)));
      const handled = new Set(records.map(keyOf));
      for (const file of leftovers) if (!handled.has(keyOf(file))) await attempt(keyOf(file), () => remove(file));
      leftovers = [];
      return failed;
    },
  };
}

function parse(kind: Kind, id: string, text: string): { record: SyncRecord | null; page?: string } {
  try {
    const { markdownFile: page, ...data } = JSON.parse(text);
    return { record: toRecord(kind, id, data), page: typeof page === "string" && PAGE_FILE.test(page) ? page : undefined };
  } catch {
    return { record: null };
  }
}

/** Damaged entries are skipped: every device adds its own deletions again. */
async function readDeletions(root: FileSystemDirectoryHandle): Promise<Deletion[]> {
  try {
    const list = JSON.parse((await readFile(root, DELETIONS)) ?? "[]");
    return Array.isArray(list) ? list.flatMap((d) => deletion.safeParse(d).data ?? []) : [];
  } catch (err) {
    if (err instanceof SyntaxError) return [];
    throw err;
  }
}

// ---- readable reports -------------------------------------------------------

// marks a page as askvault's own, so a file the user made is never touched
const markFor = (id: string) => `---\naskvault: ${id}\n---\n`;

/** Mac and Windows disks take names that differ only by capitals, or by how accents are written, for the same one. */
const onDisk = (name: string) => name.normalize("NFC").toLowerCase();

/** A title every system accepts as a file name. */
export function fileNameFor(title: string): string {
  const name = title
    .replace(/[\p{Cc}<>:"/\\|?*#^[\]]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  let short = "";
  for (const letter of name) {
    if (new TextEncoder().encode(short + letter).length > 120) break;
    short += letter;
  }
  short = short.replace(/^[. ]+|[. ]+$/g, "");
  // Windows keeps these names for itself
  return !short || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `Report ${short}`.trim() : short;
}

// ---- files ------------------------------------------------------------------

const subfolder = (root: FileSystemDirectoryHandle, name: string) =>
  root.getDirectoryHandle(name).catch(unlessMissing);

async function readFile(folder: FileSystemDirectoryHandle, name: string): Promise<string | null> {
  const handle = await folder.getFileHandle(name).catch(unlessMissing);
  return handle ? (await handle.getFile()).text() : null;
}

/** Chrome writes to a temporary file first, so a file is never left half written. */
async function writeFile(folder: FileSystemDirectoryHandle, name: string, text: string) {
  const file = await (await folder.getFileHandle(name, { create: true })).createWritable();
  try {
    await file.write(text);
    await file.close();
  } catch (err) {
    await file.abort().catch(() => {});
    throw err;
  }
}

function unlessMissing(err: unknown): null {
  if ((err as Error)?.name === "NotFoundError") return null;
  throw err;
}

export const isFolderProblem = (err: unknown) =>
  ["NotAllowedError", "NotFoundError", "QuotaExceededError"].includes((err as Error)?.name);

function entriesOf(folder: FileSystemDirectoryHandle): AsyncIterable<[string, FileSystemHandle]> {
  // async iteration isn't in TS's DOM types yet
  return (folder as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
}

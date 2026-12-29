/**
 * An in-memory folder that behaves like Chrome's folder handles. Vaults are
 * read-only: any attempt to create or write throws, as it would in Chrome.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface FakeFile {
  text: string;
  modified: number;
}

export class FakeFolder {
  /** Change this between calls to edit, add, move or delete files. */
  files = new Map<string, FakeFile>();
  /** Set to make every access fail, as when permission is lost. */
  revoked = false;
  reads = 0;
  /** Set to make the text of a file take a while. */
  hold: ((path: string) => Promise<void> | undefined) | null = null;

  constructor(files: Record<string, string> = {}, readonly name = "Vault", readonly writable = false) {
    for (const [path, text] of Object.entries(files)) this.write(path, text, 1_700_000_000_000);
  }
  write(path: string, text: string, modified = Date.now()) {
    this.files.set(path, { text, modified });
  }
  get handle(): FileSystemDirectoryHandle {
    return dir(this, "");
  }
}

const fail = (name: string, message = name) => {
  throw Object.assign(new Error(message), { name });
};

function dir(f: FakeFolder, prefix: string): any {
  const check = () => f.revoked && fail("NotAllowedError", "Permission lost");
  const children = () => {
    const names = new Map<string, "file" | "directory">();
    for (const path of f.files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const [head, ...rest] = path.slice(prefix.length).split("/");
      names.set(head, rest.length ? "directory" : "file");
    }
    return names;
  };
  const child = (name: string, kind: "file" | "directory") =>
    kind === "file" ? file(f, prefix + name) : dir(f, `${prefix}${name}/`);
  return {
    kind: "directory",
    name: prefix ? prefix.split("/").at(-2) : f.name,
    __folder: f,
    __prefix: prefix,
    async *entries() {
      check();
      for (const [name, kind] of children()) yield [name, child(name, kind)];
    },
    async *keys() {
      check();
      yield* children().keys();
    },
    async *values() {
      check();
      for (const [name, kind] of children()) yield child(name, kind);
    },
    async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
      check();
      if (children().get(name) !== "directory") {
        if (!opts?.create) fail("NotFoundError");
        if (!f.writable) fail("NoModificationAllowedError", "Tried to create a folder in a read-only vault");
      }
      return child(name, "directory");
    },
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      check();
      if (children().get(name) !== "file") {
        if (!opts?.create) fail("NotFoundError");
        if (!f.writable) fail("NoModificationAllowedError", "Tried to create a file in a read-only vault");
        f.write(prefix + name, "");
      }
      return child(name, "file");
    },
    async removeEntry(name: string) {
      check();
      if (!f.writable) fail("NoModificationAllowedError", "Tried to delete from a read-only vault");
      for (const path of [...f.files.keys()])
        if (path === prefix + name || path.startsWith(`${prefix}${name}/`)) f.files.delete(path);
    },
    async isSameEntry(other: any) {
      return other.__folder === f && other.__prefix === prefix;
    },
    async resolve(other: any) {
      if (other.__folder !== f || !other.__prefix?.startsWith(prefix)) return null;
      return other.__prefix.slice(prefix.length).split("/").filter(Boolean);
    },
    queryPermission: async () => (f.revoked ? "prompt" : "granted"),
    requestPermission: async () => (f.revoked ? "denied" : "granted"),
  };
}

function file(f: FakeFolder, path: string): any {
  return {
    kind: "file",
    name: path.split("/").at(-1),
    async getFile() {
      if (f.revoked) fail("NotAllowedError", "Permission lost");
      const found = f.files.get(path) ?? fail("NotFoundError")!;
      const { text, modified } = found as unknown as FakeFile;
      return {
        name: path.split("/").at(-1),
        size: new TextEncoder().encode(text).length,
        lastModified: modified,
        text: async () => {
          f.reads++;
          await f.hold?.(path);
          return text;
        },
      };
    },
    async createWritable() {
      if (!f.writable) fail("NoModificationAllowedError", "Tried to write to a read-only vault");
      let next = "";
      return {
        write: async (chunk: string) => void (next += chunk),
        close: async () => f.write(path, next),
        abort: async () => {},
      };
    },
  };
}

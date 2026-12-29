/** Folders as an upload field or a drop gives them, made from the same made-up files as `FakeFolder`. */

/* eslint-disable @typescript-eslint/no-explicit-any */

export const fail = (name: string) => Object.assign(new Error(name), { name });

/** A file whose reads can be made to fail once it has changed on disk, or to give the new text under the old date, as Firefox does. */
export function diskFile(path: string, text: string, lastModified = 1_700_000_000_000) {
  const file = new File([text], path.split("/").at(-1)!, { lastModified });
  const state = { gone: null as string | null, reads: 0, now: null as string | null };
  const guard = (read: () => Promise<any>) => async () => {
    if (state.gone) throw fail(state.gone);
    state.reads++;
    return read();
  };
  const slice = file.slice.bind(file);
  const whole = slice();
  Object.assign(file, {
    text: guard(async () => state.now ?? new TextDecoder().decode(await new Response(whole).arrayBuffer())),
    arrayBuffer: guard(file.arrayBuffer.bind(file)),
    slice: (...at: number[]) => Object.assign(slice(...at), { arrayBuffer: guard(async () => new ArrayBuffer(0)) }),
  });
  return { file, state };
}

/** What `<input webkitdirectory>` holds: every file there is, in no certain order, with the top folder in front. */
export function fileList(files: Record<string, string>, top = "Vault") {
  const disk = new Map(Object.entries(files).map(([path, text]) => [path, diskFile(path, text)]));
  const list = [...disk].map(([path, { file }]) => Object.defineProperty(file, "webkitRelativePath", { value: `${top}/${path}` }));
  list.sort((a, b) => b.name.localeCompare(a.name));
  return { list: list as unknown as FileList, disk };
}

/** What a drop holds in browsers without folder handles. `readEntries` gives at most 100 at a time, as in the real one. */
export function dropped(files: Record<string, string>, top = "Vault") {
  const opened: string[] = [];
  const paths = Object.keys(files);
  const entry = (name: string, prefix: string): any => {
    if (!prefix.endsWith("/")) return { isFile: true, isDirectory: false, name, file: (done: (f: File) => void) => done(diskFile(prefix, files[prefix]).file) };
    const inside = paths.map((p) => `${top}/${p}`).filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
    const names = [...new Set(inside.map((p) => (p.includes("/") ? `${p.split("/")[0]}/` : p)))];
    return {
      isFile: false, isDirectory: true, name,
      createReader() {
        opened.push(prefix);
        let at = 0;
        return {
          readEntries(done: (some: any[]) => void) {
            const some = names.slice(at, (at += 100));
            queueMicrotask(() => done(some.map((n) => (n.endsWith("/") ? entry(n.slice(0, -1), prefix + n) : { ...entry(n, `${prefix}${n}`.slice(top.length + 1)), name: n }))));
          },
        };
      },
    };
  };
  let live = true; // the browser empties the list as soon as the event is over
  queueMicrotask(() => (live = false));
  const item = { kind: "file", webkitGetAsEntry: () => (live ? entry(top, `${top}/`) : null) };
  return { items: [item] as unknown as DataTransferItemList, opened };
}

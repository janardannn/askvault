import type { Facets, NoteMeta } from "@/lib/engine/protocol";
import { folderOf } from "./format";

export interface FolderNode {
  path: string;
  name: string;
  count: number; // includes subfolders
  folders: FolderNode[];
  notes: NoteMeta[]; // directly inside
}

/** The vault as a tree. The root holds notes that are in no folder. */
export function folderTree(facets: Facets, notes: NoteMeta[]): FolderNode {
  const root: FolderNode = { path: "", name: "", count: notes.length, folders: [], notes: [] };
  const byPath = new Map([["", root]]);
  for (const f of [...facets.folders].sort((a, b) => a.path.localeCompare(b.path))) {
    const node: FolderNode = { path: f.path, name: f.path.split("/").pop()!, count: f.notes, folders: [], notes: [] };
    byPath.set(f.path, node);
    (byPath.get(folderOf(f.path)) ?? root).folders.push(node);
  }
  for (const n of notes) byPath.get(folderOf(n.path))?.notes.push(n);
  return root;
}

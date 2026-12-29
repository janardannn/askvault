"use client";

import { useState } from "react";
import { count, plural } from "@/app/lib/format";

export interface ListedFolder {
  path: string;
  /** Null when it is left out already, so nobody has counted. */
  notes: number | null;
}

/** Folders to tick. One that is ticked covers everything in it. */
export function FolderList({ folders, picked, onPicked }: { folders: ListedFolder[]; picked: string[]; onPicked: (next: string[]) => void }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const above = (path: string) => picked.find((p) => path !== p && path.startsWith(`${p}/`));
  const toggle = (path: string) =>
    // a folder covers everything in it, so its subfolders needn't be listed too
    onPicked(picked.includes(path) ? picked.filter((p) => p !== path) : [...picked.filter((p) => !p.startsWith(`${path}/`)), path]);
  return (
    <>
      {folders.length > 10 && (
        <input type="search" className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Find in ${count(folders.length)} folders`} aria-label="Find a folder" />
      )}
      <ul className="check-list">
        {folders
          .filter((f) => f.path.toLowerCase().includes(q))
          .map((f) => {
            const parent = above(f.path);
            return (
              <li key={f.path} style={{ paddingLeft: q ? 0 : (f.path.split("/").length - 1) * 18 }}>
                <label>
                  <input type="checkbox" checked={picked.includes(f.path) || !!parent} disabled={!!parent} onChange={() => toggle(f.path)} />
                  <span>{q ? f.path : f.path.split("/").pop()}</span>
                  <span className="count">{f.notes === null ? "left out" : plural(f.notes, "note")}</span>
                </label>
              </li>
            );
          })}
      </ul>
    </>
  );
}

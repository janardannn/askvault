"use client";

import { useCallback, useEffect, useState } from "react";
import type { Engine } from "./engine/protocol";

export interface LoadedNote {
  text: string; // every page so far
  page: number;
  pages: number;
  modifiedAt: string;
}

const lineCount = (text: string) => text.split("\n").length;

/** Reads a note page by page, far enough to include `line`. `version` changes when the file does. */
export function useNote(engine: Engine, path: string, line: number | undefined, version: string) {
  const [note, setNote] = useState<LoadedNote | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(
    async (from: LoadedNote | null, enough: (n: LoadedNote) => boolean) => {
      let now = from;
      while (!now || (now.page < now.pages && !enough(now))) {
        const next = await engine.readNote(path, { page: (now?.page ?? 0) + 1 });
        now = { text: (now?.text ?? "") + next.content, page: next.page, pages: next.pages, modifiedAt: next.modifiedAt };
      }
      return now;
    },
    [engine, path],
  );

  useEffect(() => {
    let live = true;
    setError(null);
    read(null, (n) => !line || lineCount(n.text) > line).then(
      (n) => live && setNote(n),
      (err) => {
        if (!live) return;
        setNote(null);
        setError(err instanceof Error ? err.message : "This note couldn't be opened.");
      },
    );
    return () => {
      live = false;
    };
  }, [read, line, version]);

  const more = useCallback(() => {
    if (note) void read(note, (n) => n.page > note.page).then(setNote, () => {});
  }, [note, read]);

  return { note, error, more };
}

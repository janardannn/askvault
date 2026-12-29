"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { deskIfOpen } from "./desk";
import type { Engine, Facets, IndexStatus, NoteMeta } from "./engine/protocol";
import { engineConfig, getSettings, useSettings } from "./settings";
import type { Workspace } from "./workspace";

export interface VaultView {
  label: string;
  status: IndexStatus | null;
  /** Every note, A to Z. null until the first list has loaded. */
  notes: NoteMeta[] | null;
  facets: Facets;
  sync: () => void;
}

const NO_FACETS: Facets = { folders: [], tags: [] };
const PAGE = 100;

export const VaultContext = createContext<VaultView>({
  label: "",
  status: null,
  notes: null,
  facets: NO_FACETS,
  sync: () => {},
});
export const useVault = () => useContext(VaultContext);

export async function allNotes(engine: Engine): Promise<NoteMeta[]> {
  const first = await engine.listNotes({ sort: "path", limit: PAGE });
  const offsets: number[] = [];
  for (let at = first.notes.length; at < first.total && first.notes.length; at += first.notes.length) offsets.push(at);
  const rest = await Promise.all(offsets.map((offset) => engine.listNotes({ sort: "path", limit: PAGE, offset })));
  return [first, ...rest].flatMap((p) => p.notes);
}

/** Keeps the engine configured and in step with the folder, and the lists fresh. */
export function useVaultView(ws: Workspace, label: string): VaultView {
  const { engine, vaultId, files } = ws;
  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [notes, setNotes] = useState<NoteMeta[] | null>(null);
  const [facets, setFacets] = useState<Facets>(NO_FACETS);
  const syncNow = useRef(() => {});

  // always with the settings as they are now: another tab may have left out a folder since,
  // and either of these can be the moment this tab starts reading and sending notes
  const configure = useCallback(() => engine.configure(engineConfig(getSettings(), vaultId)), [engine, vaultId]);
  // what this tab doesn't know yet can be a folder that was left out in another browser, so it asks first.
  // without an answer nothing can be sent either, because all of that goes through the same server
  const look = useCallback(async () => {
    await deskIfOpen()?.refresh().catch(() => {});
    syncNow.current();
  }, []);
  // a failed sync is reported through the engine's status, so nothing is lost here
  const sync = useCallback(() => {
    files.refresh(); // pictures and PDFs may have changed as well
    void configure().then(() => engine.sync()).then(setStatus, () => {});
  }, [engine, files, configure]);
  syncNow.current = sync;

  useEffect(() => {
    let live = true;
    const off = engine.onStatus((s) => live && setStatus(s));
    engine.status().then((s) => live && setStatus((now) => now ?? s), () => {});
    return () => {
      live = false;
      off();
    };
  }, [engine]);

  const config = JSON.stringify(engineConfig(useSettings(), vaultId));
  useEffect(sync, [sync, config]);

  useEffect(() => {
    const onFocus = () => void look();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      syncNow.current = () => {}; // an answer that comes after closing starts nothing
    };
  }, [look]);

  const updatedAt = status?.updatedAt ?? null;
  useEffect(() => {
    if (updatedAt === null) return;
    let live = true;
    Promise.all([allNotes(engine), engine.facets()]).then(
      ([list, f]) => {
        if (!live) return;
        setNotes(list);
        setFacets(f);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [engine, updatedAt]);

  return useMemo(() => ({ label, status, notes, facets, sync }), [label, status, notes, facets, sync]);
}

"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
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
  /** Moves the notes from another tab to this one. */
  takeOver: () => Promise<IndexStatus>;
}

const NO_FACETS: Facets = { folders: [], tags: [] };
const PAGE = 100;

export const VaultContext = createContext<VaultView>({
  label: "",
  status: null,
  notes: null,
  facets: NO_FACETS,
  sync: () => {},
  takeOver: () => Promise.reject(new Error("No vault is open.")),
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
export function useVaultView(ws: Workspace, label: string, apiKey: string): VaultView {
  const { engine, vaultId, files } = ws;
  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [notes, setNotes] = useState<NoteMeta[] | null>(null);
  const [facets, setFacets] = useState<Facets>(NO_FACETS);

  // always with the settings as they are now: another tab may have left out a folder since,
  // and either of these can be the moment this tab starts reading and sending notes
  const configure = useCallback(() => engine.configure(engineConfig(getSettings(), apiKey, vaultId)), [engine, apiKey, vaultId]);
  // a failed sync is reported through the engine's status, so nothing is lost here
  const sync = useCallback(() => {
    files.refresh(); // pictures and PDFs may have changed as well
    void configure().then(() => engine.sync()).then(setStatus, () => {});
  }, [engine, files, configure]);
  const takeOver = useCallback(() => configure().then(() => engine.takeOver()), [engine, configure]);

  useEffect(() => {
    let live = true;
    const off = engine.onStatus((s) => live && setStatus(s));
    engine.status().then((s) => live && setStatus((now) => now ?? s), () => {});
    return () => {
      live = false;
      off();
    };
  }, [engine]);

  const config = JSON.stringify(engineConfig(useSettings(), apiKey, vaultId));
  useEffect(sync, [sync, config]);

  useEffect(() => {
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [sync]);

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

  return useMemo(() => ({ label, status, notes, facets, sync, takeOver }), [label, status, notes, facets, sync, takeOver]);
}

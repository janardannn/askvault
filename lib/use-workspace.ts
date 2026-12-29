"use client";

import { createContext, useContext } from "react";
import type { Instead } from "@/app/lib/status-text";
import { hasNotes } from "./engine/none";
import type { Workspace } from "./workspace";

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const ws = useContext(WorkspaceContext);
  if (!ws) throw new Error("useWorkspace needs an open vault");
  return ws;
}

/** What is open when it isn't a folder on this computer. */
export function useInstead(): Instead {
  const { copy, engine } = useWorkspace();
  return hasNotes(engine) ? (copy ? { copy: copy.at } : null) : "no notes";
}

/** Runs are saved note by note, so pausing here loses nothing. */
export async function closeWorkspace(ws: Workspace): Promise<void> {
  const reports = await ws.analysis.list().catch(() => []);
  const running = reports.filter((r) => r.state === "running" && r.vaultId === ws.vaultId);
  await Promise.allSettled(running.map((r) => ws.analysis.pause(r.id)));
  await ws.engine.close().catch(() => {});
}

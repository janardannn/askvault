"use client";

import { useState } from "react";
import { count } from "@/app/lib/format";
import { childrenOf, type Graph, type MemoryNode } from "@/lib/memory/graph";
import { Icon } from "../ui/Icon";
import { THEME_COLOURS } from "./MemoryGraph";

/** Themes in the order of the picture, so that both have the same colours. */
export const themesOf = (graph: Graph) => childrenOf(graph, null).sort((a, b) => a.id.localeCompare(b.id));

/** The memory as a list that folds. `found` leaves only what fits a search, with what it belongs to. */
export function MemoryTree({ graph, chosen, found = null, unfolded = false, onChoose }: { graph: Graph; chosen: string | null; found?: ReadonlySet<string> | null; /** Themes start open. */ unfolded?: boolean; onChoose: (id: string) => void }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(unfolded ? themesOf(graph).map((t) => t.id) : []));
  const toggle = (id: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const rows = (nodes: MemoryNode[], colour: string): React.ReactNode =>
    nodes
      .filter((n) => !found || found.has(n.id))
      .map((n) => {
        const below = childrenOf(graph, n.id).sort((a, b) => Number(a.kind === "point") - Number(b.kind === "point") || b.at - a.at);
        const isOpen = !!found || open.has(n.id);
        return (
          <li key={n.id}>
            <div className={`tree-row ${n.id === chosen ? "active" : ""}`}>
              {below.length ? (
                <button type="button" className="tree-toggle" aria-expanded={isOpen} aria-label={`What is below ${n.title}`} onClick={() => toggle(n.id)}>
                  <Icon name="right" size={12} />
                </button>
              ) : (
                <span className="tree-toggle" />
              )}
              <button type="button" className="tree-name" title={n.text || undefined} onClick={() => onChoose(n.id)}>
                <span className={`node-dot ${n.kind}`} style={{ "--dot": `rgb(${colour})` } as React.CSSProperties} />
                <span className="lib-title">{n.title}</span>
                {n.pinned && <Icon name="pin" size={12} />}
                {below.length > 0 && <span className="count">{count(below.length)}</span>}
              </button>
            </div>
            {isOpen && below.length > 0 && <ul>{rows(below, colour)}</ul>}
          </li>
        );
      });
  return <ul className="tree memory-tree">{themesOf(graph).map((t, i) => rows([t], THEME_COLOURS[i % THEME_COLOURS.length]))}</ul>;
}

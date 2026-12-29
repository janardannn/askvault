"use client";

import { count, plural } from "@/app/lib/format";
import { useActions } from "@/lib/use-actions";
import { useGraph } from "@/lib/use-memory";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Popover";

/** What of the memory went along with a question. Its words are only here while the memory is open. */
export function Recalled({ ids }: { ids: string[] }) {
  const graph = useGraph();
  const { openMemory } = useActions();
  const entries = ids.flatMap((id) => graph.nodes[id] ?? []);
  if (!entries.length) return null;
  return (
    <Popover
      label="From your memory"
      className="recalled"
      buttonClass="foot-btn"
      button={
        <>
          <Icon name="memory" size={14} />
          {count(entries.length)} from memory
        </>
      }
    >
      {(close) => (
        <>
          <p className="side-note">{plural(entries.length, "entry", "entries")} went along with your question as background.</p>
          <ul className="picker-list">
            {entries.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className="kind"
                  title={n.text || undefined}
                  onClick={() => {
                    close();
                    openMemory(n.id);
                  }}
                >
                  <span className={`node-dot ${n.kind}`} />
                  <span className="picker-label">
                    {n.title} {n.text && <small>{n.text}</small>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Popover>
  );
}

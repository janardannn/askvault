"use client";

import { useEffect, useRef, useState } from "react";
import { shortDate } from "@/app/lib/format";
import { branchOf, childrenOf, MOST, newNodeId, pathOf, type Graph, type MemoryNode, type NodeKind, type Origin } from "@/lib/memory/graph";
import type { Memory } from "@/lib/memory/memory";
import { useHidden } from "@/lib/hidden";
import { useActions } from "@/lib/use-actions";
import { ConfirmButton } from "../ui/controls";
import { Icon, IconButton, type IconName } from "../ui/Icon";

export const YOU = (): Origin => ({ kind: "self", id: "", title: "Changed by you", at: Date.now() });
const KIND: Record<NodeKind, string> = { theme: "Theme", branch: "Branch", point: "Point" };
const FROM: Record<Origin["kind"], IconName> = { chat: "chat", report: "report", note: "note", self: "user" };

/** Everything about one node, and what can be done with it. */
export function NodeCard({ graph, node, memory, onChoose }: { graph: Graph; node: MemoryNode; memory: Memory; onChoose: (id: string | null) => void }) {
  const { openChat, openReport, openNote } = useActions();
  const { isOut } = useHidden();
  const from = node.from.filter(({ kind, id }) => (kind !== "chat" && kind !== "report") || !isOut(kind, id));
  const [form, setForm] = useState<"edit" | "add" | null>(null);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => setForm(null), [node.id]);
  const above = pathOf(graph, node.id).slice(1).reverse();
  const below = childrenOf(graph, node.id).sort((a, b) => b.at - a.at);
  const all = branchOf(graph, node.id).length - 1;
  const canHold = node.kind !== "point" && above.length + 1 < MOST.depth;
  const open = ({ kind, id }: Origin) => (kind === "chat" ? () => openChat(id) : kind === "report" ? () => openReport(id) : kind === "note" ? () => openNote({ path: id }) : null);

  return (
    <article className="node-card" aria-label={node.title}>
      <div className="node-top">
        <nav aria-label="Belongs to">
          {above.map((n) => (
            <span key={n.id}>
              <button type="button" className="text-btn" onClick={() => onChoose(n.id)}>
                {n.title}
              </button>
              <Icon name="right" size={11} />
            </span>
          ))}
          <span className="lib-meta">{KIND[node.kind]}</span>
        </nav>
        <IconButton icon="close" label="Close" onClick={() => onChoose(null)} />
      </div>
      {form === "edit" ? (
        <NodeForm
          title={node.title}
          text={node.text}
          button="Save"
          onCancel={() => setForm(null)}
          onSave={(title, text) => {
            memory.steps([{ do: "change", id: node.id, title, text, sure: "said" }], YOU());
            setForm(null);
          }}
        />
      ) : (
        <>
          <h3 ref={head}>{node.title}</h3>
          {node.text && <p>{node.text}</p>}
          <p className="lib-meta">{node.sure === "said" ? "You said so" : "askvault concluded this"}, {shortDate(node.at)}</p>
          <div className="node-actions">
            <button type="button" className="ghost-sm" onClick={() => setForm("edit")}>
              <Icon name="pencil" size={14} />
              Edit
            </button>
            <button type="button" className="ghost-sm" aria-pressed={!!node.pinned} title="What is pinned goes along with every question" onClick={() => memory.steps([{ do: node.pinned ? "unpin" : "pin", id: node.id }], null)}>
              <Icon name="pin" size={14} />
              {node.pinned ? "Unpin" : "Pin"}
            </button>
            {canHold && (
              <button type="button" className="ghost-sm" onClick={() => setForm("add")}>
                <Icon name="plus" size={14} />
                Add below
              </button>
            )}
            <ConfirmButton
              confirm={all ? `Delete it and ${all} below?` : "Delete it?"}
              label={`Delete ${node.title}`}
              onConfirm={() => {
                memory.steps([{ do: "delete", id: node.id }], YOU());
                onChoose(node.parent);
              }}
            >
              <Icon name="trash" size={14} />
              Delete
            </ConfirmButton>
          </div>
        </>
      )}
      {form === "add" && (
        <NodeForm
          title=""
          text=""
          button="Add"
          onCancel={() => setForm(null)}
          onSave={(title, text) => {
            memory.steps([{ do: "add", id: newNodeId(), kind: "point", title, text, parent: node.id, sure: "said" }], YOU());
            setForm(null);
          }}
        />
      )}
      <Others title="Below it" nodes={below} onChoose={onChoose} />
      <Others title="Linked with" nodes={node.links.flatMap((id) => graph.nodes[id] ?? [])} onChoose={onChoose} />
      {from.length > 0 && (
        <section>
          <h4>Where it comes from</h4>
          <ul>
            {from.map((f) => {
              const go = open(f);
              const what = (
                <>
                  <Icon name={FROM[f.kind]} size={14} />
                  <span className="lib-title">{f.title || "Untitled"}</span>
                  <span className="lib-meta">{shortDate(f.at)}</span>
                </>
              );
              return (
                <li key={`${f.kind}/${f.id}/${f.at}`}>
                  {go ? (
                    <button type="button" className="node-row kind" onClick={go}>
                      {what}
                    </button>
                  ) : (
                    <span className="node-row kind">{what}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </article>
  );
}

function Others({ title, nodes, onChoose }: { title: string; nodes: MemoryNode[]; onChoose: (id: string) => void }) {
  if (!nodes.length) return null;
  return (
    <section>
      <h4>{title}</h4>
      <ul>
        {nodes.map((n) => (
          <li key={n.id}>
            <button type="button" className="node-row" onClick={() => onChoose(n.id)}>
              <span className="lib-title">{n.title}</span>
              {n.text && <span className="node-text">{n.text}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NodeForm({ title: was, text: before, button, onSave, onCancel }: { title: string; text: string; button: string; onSave: (title: string, text: string) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(was);
  const [text, setText] = useState(before);
  return (
    <form
      className="node-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) onSave(title, text);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <input className="field" autoFocus value={title} maxLength={MOST.title} placeholder="In a few words" aria-label="Title" onChange={(e) => setTitle(e.target.value)} />
      <textarea className="field" rows={3} value={text} maxLength={MOST.text} placeholder="One or two sentences" aria-label="Text" onChange={(e) => setText(e.target.value)} />
      <div className="node-actions">
        <button type="submit" className="primary-sm" disabled={!title.trim()}>
          {button}
        </button>
        <button type="button" className="ghost-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

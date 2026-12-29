"use client";

import { useDeferredValue, useMemo, useRef, useState } from "react";
import { ago, count, finely, plural } from "@/app/lib/format";
import { newNodeId, pathOf, whyStays, type Learned } from "@/lib/memory/graph";
import { matching } from "@/lib/memory/recall";
import { learnsFromOpened, whatItReads } from "@/lib/memory/teacher";
import { usePrices, useSettings } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";
import { useGraph, useMemory, useSafeState } from "@/lib/use-memory";
import { PassphraseForm } from "../gate/Passphrase";
import { Empty, Loading, Segmented } from "../ui/controls";
import { Icon, IconButton } from "../ui/Icon";
import { MemoryGraph, type GraphHandle } from "./MemoryGraph";
import { MemoryTree } from "./MemoryTree";
import { NodeCard, NodeForm, YOU } from "./NodeCard";

type As = "graph" | "list" | "learned";

/** The whole memory over the window: as a graph, as a list, and what was learned last. */
export function MemoryView({ chosen, onChoose, onClose, onLearnNotes }: { chosen: string | null; onChoose: (id: string | null) => void; onClose: () => void; /** Null without a folder. */ onLearnNotes: (() => void) | null }) {
  const { memory, problem, learning } = useMemory();
  const { openSettings } = useActions();
  const graph = useGraph();
  const [as, setAs] = useState<As>("graph");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const picture = useRef<GraphHandle>(null);
  const q = useDeferredValue(query.trim());
  const found = useMemo(() => {
    if (!q) return null;
    const small = q.toLowerCase();
    const hits = new Set([...matching(graph, q), ...Object.values(graph.nodes).filter((n) => `${n.title} ${n.text}`.toLowerCase().includes(small))].map((n) => n.id));
    return new Set([...hits].flatMap((id) => pathOf(graph, id).map((n) => n.id)));
  }, [graph, q]);
  const size = Object.keys(graph.nodes).length;
  const hasLearned = graph.learned.length > 0;
  const node = chosen ? graph.nodes[chosen] : undefined;

  return (
    <div className="stream wide memory-view" role="region" aria-label="Memory">
      <div className="memory-head">
        <button type="button" className="ghost-sm" onClick={onClose}>
          <Icon name="left" size={14} />
          Back to the chat
        </button>
        <div className="memory-title">
          <h2>What askvault remembers</h2>
          <span className="lib-meta">
            {memory ? plural(size, "entry", "entries") : "Locked"}
            {learning && ", learning now"}
          </span>
        </div>
        {memory && (size > 0 || hasLearned) && (
          <Segmented
            label="Shown as"
            value={as}
            onChange={setAs}
            options={[
              { id: "graph", label: "Graph", icon: "meaning" },
              { id: "list", label: "List", icon: "stack" },
              { id: "learned", label: "Learned", icon: "clock" },
            ]}
          />
        )}
      </div>
      {!memory ? (
        <Closed problem={problem} />
      ) : (
        <div className="memory-body">
          {memory.problem && (
            <p className="set-warning" role="status">
              Your latest changes aren’t saved yet. {memory.problem}{" "}
              <button type="button" className="text-btn" onClick={memory.retry}>
                Try again
              </button>
            </p>
          )}
          <Trouble />
          {as === "learned" && (size > 0 || hasLearned) ? (
            <LearnedList onChoose={(id) => (setAs("graph"), onChoose(id))} />
          ) : size === 0 ? (
            <div className="memory-empty">
              <span className="tile tone-memory">
                <Icon name="memory" size={26} />
              </span>
              <h3>{hasLearned ? "Nothing left" : "Nothing yet"}</h3>
              {hasLearned && <p>What was deleted can be undone under Learned.</p>}
              <HowItLearns />
              <div className="node-actions">
                <button type="button" className="primary-sm" onClick={() => setAdding(true)}>
                  <Icon name="plus" size={14} />
                  Add a theme
                </button>
                {onLearnNotes && (
                  <button type="button" className="ghost-sm" onClick={onLearnNotes}>
                    <Icon name="note" size={14} />
                    Learn from notes
                  </button>
                )}
                <button type="button" className="ghost-sm" onClick={() => openSettings("memory")}>
                  <Icon name="sliders" size={14} />
                  Settings
                </button>
              </div>
              {adding && <AddTheme onDone={() => setAdding(false)} />}
            </div>
          ) : (
            <>
              <div className="memory-tools">
                <div className="side-search">
                  <Icon name="search" size={15} />
                  <input type="search" className="field" value={query} placeholder="Search the memory" aria-label="Search the memory" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && found?.size && picture.current?.fit(found)} />
                </div>
                <button type="button" className="ghost-sm" onClick={() => setAdding(!adding)} aria-expanded={adding}>
                  <Icon name="plus" size={14} />
                  Theme
                </button>
                {onLearnNotes && (
                  <button type="button" className="ghost-sm" onClick={onLearnNotes}>
                    <Icon name="note" size={14} />
                    Learn from notes
                  </button>
                )}
                {found && <span className="lib-meta" role="status">{found.size ? `${count(found.size)} shown` : "Nothing fits"}</span>}
              </div>
              {adding && <AddTheme onDone={() => setAdding(false)} />}
              {as === "graph" ? (
                <div className="memory-stage">
                  <MemoryGraph ref={picture} graph={graph} chosen={chosen} found={found} onChoose={onChoose} />
                  <div className="memory-zoom">
                    <IconButton icon="plus" label="Closer" onClick={() => picture.current?.zoom(1.35)} />
                    <IconButton icon="minus" label="Further away" onClick={() => picture.current?.zoom(1 / 1.35)} />
                    <IconButton icon="wide" label="Show all of it" onClick={() => picture.current?.fit()} />
                  </div>
                </div>
              ) : (
                <div className="memory-list">
                  <MemoryTree graph={graph} chosen={chosen} found={found} unfolded onChoose={onChoose} />
                </div>
              )}
              {node && <NodeCard graph={graph} node={node} memory={memory} onChoose={onChoose} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Why learning failed the last time, until it works again. */
export function Trouble() {
  const { trouble } = useMemory();
  const { openSettings } = useActions();
  return trouble ? (
    <p className="set-warning" role="status">
      It couldn’t learn the last time. {trouble}{" "}
      <button type="button" className="text-btn" onClick={() => openSettings("memory")}>
        Settings
      </button>
    </p>
  ) : null;
}

/** For a memory with nothing in it: where it learns from, and whether it has looked. */
export function HowItLearns() {
  const { learning } = useMemory();
  const { seen, learned } = useGraph();
  const settings = useSettings();
  const chats = Object.keys(seen).length;
  return (
    <>
      <p>
        {!settings.memory.learn
          ? "Learning is switched off, so only what you add or ask for is remembered."
          : `askvault learns from your chats${learnsFromOpened(settings) ? " and the notes they open" : ""} while you use it: what matters to you, what you decided, how you like your answers.`}{" "}
        Say “remember that …” in any chat, add something yourself, or let it read whole folders.
      </p>
      {settings.memory.learn && chats > 0 && !learned.length && (
        <p role="status">
          {learning ? "It is learning right now." : `It has been through ${plural(chats, "chat")} so far and found nothing about you to keep. Questions about your own notes, plans and decisions teach it the most.`}
        </p>
      )}
    </>
  );
}

/** Before the passphrase was given, or when there is none yet. */
export function Closed({ problem }: { problem: string | null }) {
  const { safe, tryAgain } = useMemory();
  const state = useSafeState();
  const settings = useSettings();
  const { learn } = settings.memory;
  if (problem)
    return (
      <Empty title="Your memory can’t be opened">
        {problem}{" "}
        {tryAgain && (
          <button type="button" className="text-btn" onClick={tryAgain}>
            Try again
          </button>
        )}
      </Empty>
    );
  if (!safe || state.is === "unknown" || state.is === "open") return <Loading label="Opening your memory" />;
  return (
    <div className="memory-closed">
      <span className="tile tone-memory">
        <Icon name="lock" size={24} />
      </span>
      <h3>{state.is === "none" ? "A memory only you can open" : "Your memory is locked"}</h3>
      <p>
        {state.is === "none"
          ? "askvault can remember what matters to you across chats, as a graph of themes and what belongs to them. It is locked in this browser before it is saved, so it needs a passphrase of your own."
          : "Enter your passphrase to use it. Chats work without it, but the assistant doesn’t know what it remembered."}
        {state.is === "none" && learn && ` ${whatItReads(settings)} You can switch that off under Settings, Memory.`}
      </p>
      <PassphraseForm key={state.is} safe={safe} mode={state.is === "none" ? "create" : "open"} />
    </div>
  );
}

function AddTheme({ onDone }: { onDone: () => void }) {
  const { memory } = useMemory();
  return (
    <NodeForm
      title=""
      text=""
      button="Add theme"
      onCancel={onDone}
      onSave={(title, text) => {
        memory!.steps([{ do: "add", id: newNodeId(), kind: "theme", title, text, sure: "said" }], YOU());
        onDone();
      }}
    />
  );
}

const WHAT: Record<Learned["did"][number]["what"], string> = { added: "Added", changed: "Changed", deleted: "Deleted" };

const SHOWN = 6;

function Did({ did, onChoose }: { did: Learned["did"][number]; onChoose: ((id: string) => void) | null }) {
  return (
    <li>
      <span className={`learned-what ${did.what}`}>{WHAT[did.what]}</span>
      {onChoose ? (
        <button type="button" className="text-btn" onClick={() => onChoose(did.id)}>
          {did.title}
        </button>
      ) : (
        <span>{did.title}</span>
      )}
    </li>
  );
}

function LearnedList({ onChoose }: { onChoose: (id: string) => void }) {
  const { memory } = useMemory();
  const graph = useGraph();
  const prices = usePrices();
  const [stuck, setStuck] = useState<{ id: string; why: string } | null>(null);
  const undo = (id: string) => {
    const why = whyStays(graph, id);
    memory!.takeBack(id);
    setStuck(why ? { id, why: `${memory!.graph === graph ? "Nothing was undone." : "Not all of it was undone."} ${why}` } : null);
  };
  return (
    <div className="memory-list">
      <p className="lib-meta">The last {plural(graph.learned.length, "change")}.{prices && ` Learning has cost ${finely(graph.spent)} so far.`}</p>
      {!graph.learned.length && <Empty title="No changes to show" />}
      <ul className="learned">
        {graph.learned.map((l) => (
          <li key={l.id} className="source-card">
            <div className="learned-head">
              <span className="lib-title">{l.from.title || "Untitled"}</span>
              <span className="lib-meta">{ago(l.at)}</span>
              <button type="button" className="ghost-sm" onClick={() => undo(l.id)}>
                <Icon name="retry" size={13} />
                Undo
              </button>
            </div>
            {stuck?.id === l.id && (
              <p className="set-warning" role="status">
                {stuck.why}
              </p>
            )}
            <ul>{l.did.slice(0, SHOWN).map((d) => <Did key={d.id} did={d} onChoose={graph.nodes[d.id] ? onChoose : null} />)}</ul>
            {l.did.length > SHOWN && (
              <details>
                <summary className="text-btn">{count(l.did.length - SHOWN)} more</summary>
                <ul>{l.did.slice(SHOWN).map((d) => <Did key={d.id} did={d} onChoose={graph.nodes[d.id] ? onChoose : null} />)}</ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

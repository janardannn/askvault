"use client";

import { useMemo, useRef, useState } from "react";
import { finely, plural } from "@/app/lib/format";
import { readWhole } from "@/lib/analysis/read";
import { findModel, labelFor } from "@/lib/catalog";
import { estimateTokens } from "@/lib/context";
import { outline } from "@/lib/memory/graph";
import { OUTLINE } from "@/lib/memory/learn";
import { teacherFor, teacherModel } from "@/lib/memory/teacher";
import { batches, learnFromNotes, type NoteToLearn } from "@/lib/memory/teach";
import { useGraph, useMemory } from "@/lib/use-memory";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { FolderList } from "../settings/FolderList";
import { failure, ResultLine, type Result } from "../settings/parts";
import { Icon } from "../ui/Icon";

/** The instructions and what the model already knows go along every time. */
const AROUND = 1_100;
const ANSWER = 700; // tokens, on average

/** Reads chosen folders once and learns from them. The price comes first. */
export function LearnNotes({ chatModel, onDone }: { chatModel: string; onDone?: () => void }) {
  const { engine } = useWorkspace();
  const { notes, facets } = useVault();
  const { memory } = useMemory();
  const graph = useGraph();
  const [picked, setPicked] = useState<string[]>([]);
  const [every, setEvery] = useState(false);
  const [ready, setReady] = useState<NoteToLearn[] | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [result, setResult] = useState<Result>(null);
  const stop = useRef<AbortController | null>(null);
  const chosen = (notes ?? []).filter((n) => every || picked.some((p) => n.path.startsWith(`${p}/`)));
  const model = teacherModel(chatModel);

  const price = useMemo(() => {
    if (!ready) return null;
    const parts = batches(ready);
    const known = findModel(model);
    const own = estimateTokens(outline(graph, OUTLINE).text);
    const input = parts.reduce((sum, p) => sum + estimateTokens(p.text) + AROUND + own, 0);
    return { parts: parts.length, cost: known ? (input * known.inCost + parts.length * ANSWER * known.outCost) / 1e6 : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, model]); // not again for everything it learns meanwhile

  async function look() {
    setResult(null);
    const control = (stop.current = new AbortController());
    const read: NoteToLearn[] = [];
    try {
      for (const [i, n] of chosen.entries()) {
        control.signal.throwIfAborted();
        if (i % 10 === 0) setStep(`Reading ${i} of ${plural(chosen.length, "note")} here`);
        const text = await readWhole(engine, n.path).catch(() => null);
        if (text?.trim()) read.push({ path: n.path, title: n.title, modified: Date.parse(n.modifiedAt) || Date.now(), text });
      }
      if (read.length) setReady(read);
      else setResult({ ok: false, text: "None of these notes has any text." });
    } catch (err) {
      if (!control.signal.aborted) setResult(failure(err));
    } finally {
      setStep(null);
    }
  }

  async function learn() {
    if (!ready || !memory) return;
    const control = (stop.current = new AbortController());
    const before = Object.keys(memory.graph.nodes).length;
    setStep("Learning");
    try {
      const { failed, total, problem } = await learnFromNotes(memory, ready, teacherFor(control.signal, chatModel), (done, total) => setStep(`Learned from ${done} of ${plural(total, "part")}`));
      const added = Object.keys(memory.graph.nodes).length - before;
      const rest = failed ? ` ${plural(failed, "part")} of ${total} didn’t work. ${problem instanceof Error ? problem.message : ""}` : "";
      setResult({ ok: !failed, text: `Done. ${added > 0 ? `${plural(added, "new entry", "new entries")}.` : "Nothing new was worth keeping."}${rest}` });
      if (!failed) setReady(null);
      if (!failed) onDone?.();
    } catch (err) {
      setResult(control.signal.aborted ? { ok: true, text: "Stopped. What was learned until then stays." } : failure(err));
    } finally {
      setStep(null);
    }
  }

  if (!memory) return null;
  if (!notes) return <p className="side-note">Your notes are still being read.</p>;
  if (!notes.length) return <p className="side-note">There are no notes here to learn from.</p>;
  return (
    <div className="learn-notes">
      {ready && price ? (
        <>
          <p>
            The text of {plural(ready.length, "note")} goes to <strong>{labelFor(model)}</strong> in {plural(price.parts, "part")}, with your key.{" "}
            {price.cost === null ? "The price isn’t known." : price.cost === 0 ? "This model is free." : `It costs about ${finely(price.cost)}.`} What it learns is locked before it is saved.
          </p>
          <div className="node-actions">
            {step ? (
              <button type="button" className="ghost-sm" onClick={() => stop.current?.abort()}>
                <Icon name="stop" size={13} />
                Stop
              </button>
            ) : (
              <>
                <button type="button" className="primary-sm" onClick={() => void learn()}>
                  <Icon name="memory" size={14} />
                  Learn from them
                </button>
                <button type="button" className="ghost-sm" onClick={() => setReady(null)}>
                  Choose others
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="side-note">Choose folders that say something about you, such as a journal or your projects. Collected articles mostly fill the memory with other people’s thoughts.</p>
          <label className="tick">
            <input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} />
            <span>All {plural(notes.length, "note")}</span>
          </label>
          {!every && <FolderList folders={facets.folders} picked={picked} onPicked={setPicked} />}
          <div className="node-actions">
            <button type="button" className="ghost-sm" disabled={!chosen.length || !!step} onClick={() => void look()}>
              See the cost
            </button>
            {chosen.length > 0 && <span className="lib-meta">{plural(chosen.length, "note")}</span>}
          </div>
        </>
      )}
      {step && (
        <p className="side-note" role="status">
          {step}
        </p>
      )}
      <ResultLine result={result} />
    </div>
  );
}

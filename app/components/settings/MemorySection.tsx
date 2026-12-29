"use client";

import { useState } from "react";
import { downloadText } from "@/app/lib/download";
import { finely, plural } from "@/app/lib/format";
import { resolveModel } from "@/lib/catalog";
import { hasNotes } from "@/lib/engine/none";
import { asMarkdown } from "@/lib/memory/export";
import { teacherModel, whenItReads } from "@/lib/memory/teacher";
import { learnFromChats, learnFromOpened, memoryMeaningIsOn, saveSettings, useSettings } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";
import { useCatalog } from "@/lib/use-catalog";
import { useGraph, useMemory } from "@/lib/use-memory";
import { useWorkspace } from "@/lib/use-workspace";
import { LearnNotes } from "../memory/LearnNotes";
import { Closed } from "../memory/MemoryView";
import { ConfirmButton, Toggle } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { LearningModel } from "./LearningModel";
import { Row } from "./parts";

/** What askvault remembers, and what it may learn from. */
export function MemorySection({ chatPref }: { chatPref: string }) {
  const all = useSettings();
  const settings = all.memory;
  const { memory, problem } = useMemory();
  const { engine, vaultId } = useWorkspace();
  const { openMemory } = useActions();
  const graph = useGraph();
  useCatalog(); // which free model is the best one is known once the list has loaded
  const [learning, setLearning] = useState(false);
  const nodes = Object.values(graph.nodes);
  const themes = nodes.filter((n) => n.kind === "theme").length;
  const reads = whenItReads(all, teacherModel(resolveModel(chatPref)));
  const isEmpty = !nodes.length && !graph.learned.length; // what was deleted is still in the list of changes

  const learns = (
    <>
      <Row title="Learn from chats" hint={`${reads.chat} Everything it learns can be undone.`}>
        <Toggle on={settings.learn} label="Learn from chats" onChange={learnFromChats} />
      </Row>
      {settings.learn && (
        <Row title="Learn from the notes a chat opens" hint={`${reads.opened} The rest of your vault isn’t read for this.`}>
          <Toggle on={settings.notes !== false} label="Learn from the notes a chat opens" onChange={learnFromOpened} />
        </Row>
      )}
    </>
  );

  return (
    <>
      <h3>Memory</h3>
      <p className="set-lead">
        What matters to you across chats, as a graph of themes with what belongs to them. It is locked with your passphrase in this browser before it is saved.
      </p>
      {!memory ? (
        <>
          <Closed problem={problem} />
          {learns}
        </>
      ) : (
        <>
          <Row title={nodes.length ? `${plural(nodes.length, "entry", "entries")} in ${plural(themes, "theme")}` : "Nothing remembered yet"} hint={graph.spent > 0 ? `Learning has cost ${finely(graph.spent)} so far.` : "Learning uses your key."}>
            <button type="button" className="ghost-sm" onClick={() => openMemory()}>
              <Icon name="memory" size={14} />
              Open
            </button>
          </Row>
          <Row title="Use it in chats" hint={`What fits a question goes along with it to the model you chose, and the assistant can look for more. You can keep it out of a single chat below the message box.${memoryMeaningIsOn(all, vaultId) ? " Search by meaning is on, so its company gets the entries too." : ""}`}>
            <Toggle on={settings.use} label="Use the memory in chats" onChange={(use) => saveSettings((now) => ({ memory: { ...now.memory, use } }))} />
          </Row>
          {learns}
          <LearningModel chatPref={chatPref} />
          {hasNotes(engine) && (
            <Row title="Learn from whole folders" hint="Reads the folders you choose once, also what no chat has opened. You see the cost first.">
              <button type="button" className="ghost-sm" aria-expanded={learning} onClick={() => setLearning(!learning)}>
                {learning ? "Close" : "Choose notes"}
              </button>
            </Row>
          )}
          {learning && <LearnNotes chatModel={resolveModel(chatPref)} />}
          <Row title="Keep a copy" hint="A readable file on this computer. It isn’t locked.">
            <button type="button" className="ghost-sm" disabled={!nodes.length} onClick={() => downloadText("askvault-memory.md", asMarkdown(graph), "text/markdown")}>
              <Icon name="download" size={14} />
              Export
            </button>
          </Row>
          <Row title="Forget everything" hint={isEmpty ? "There is nothing to forget yet." : "Deletes all of it for good, also what could still be undone. Your chats stay, and it doesn’t learn from them again."}>
            <ConfirmButton confirm="Delete all of it?" disabled={isEmpty} onConfirm={() => memory.forgetAll()}>
              Forget everything
            </ConfirmButton>
          </Row>
        </>
      )}
    </>
  );
}

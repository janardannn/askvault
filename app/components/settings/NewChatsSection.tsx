"use client";

import { FORMATS, formatOf } from "@/lib/attach/format";
import type { AnswerFormat } from "@/lib/attach/types";
import { saveSettings, startWith, useSettings } from "@/lib/settings";
import type { Mode } from "@/lib/use-actions";
import { useActions } from "@/lib/use-actions";
import { useSafeState } from "@/lib/use-memory";
import { webNote } from "../chat/Composer";
import { Segmented, Toggle } from "../ui/controls";
import { SharedEffort, SharedModel } from "./ModelsSection";
import { Row } from "./parts";

const AUTO = "auto";

/** What every new chat starts with, so that nothing has to be switched on again. */
export function NewChatsSection({ modelPref, onModel }: { modelPref: string; onModel: (m: string) => void }) {
  const { starts, memory, chat, prices } = useSettings();
  const { openSettings } = useActions();
  const lock = useSafeState().is;
  return (
    <>
      <h3>New chats</h3>
      <p className="set-lead">What every new chat starts with. You can still change each of these in a single chat, and that chat keeps it.</p>
      <Row title="Search the web" hint={starts.web ? webNote(chat.searches) : "Lets the assistant look things up on the web when your notes aren’t enough. It costs a little for each search, and nothing when it doesn’t search."}>
        <Toggle on={starts.web} label="Start new chats with web search" onChange={(web) => startWith({ web })} />
      </Row>
      <Row
        title="Use my memory"
        hint={
          <>
            What fits a question goes along with it.{" "}
            {lock === "none" ? "You need a passphrase for it first." : lock === "closed" ? "It is locked right now." : "This is also under Memory, with what it may learn from."}{" "}
            <button type="button" className="text-btn" onClick={() => openSettings(lock === "none" || lock === "closed" ? "passphrase" : "memory")}>
              {lock === "none" ? "Set a passphrase" : lock === "closed" ? "Open it" : "Open Memory"}
            </button>
          </>
        }
      >
        <Toggle on={memory.use} label="Use my memory in chats" onChange={(use) => saveSettings((now) => ({ memory: { ...now.memory, use } }))} />
      </Row>
      <div className="set-block">
        <strong>Start in</strong>
        <div>
          <Segmented<Mode>
            label="Start new chats in"
            value={starts.mode}
            onChange={(mode) => startWith({ mode })}
            options={[
              { id: "ask", label: "Ask", icon: "chat" },
              { id: "thorough", label: "Thorough", icon: "books" },
            ]}
          />
        </div>
        <span className="muted">{starts.mode === "ask" ? "Answers from the parts of your notes that fit." : `Reads every note you choose in full and writes a report. You see the notes${prices ? " and the cost" : ""} before anything is read.`}</span>
      </div>
      <div className="set-block">
        <strong>Layout of answers</strong>
        <div>
          <Segmented<AnswerFormat | typeof AUTO>
            label="Layout of answers"
            value={starts.format ?? AUTO}
            onChange={(id) => startWith({ format: id === AUTO ? undefined : id })}
            options={[{ id: AUTO, label: "Auto" }, ...FORMATS.map(({ id, label }) => ({ id, label }))]}
          />
        </div>
        <span className="muted">{formatOf(starts.format)?.hint ?? "Whatever suits the question"}. It counts for every question, unless you choose another one below the message box.</span>
      </div>
      <SharedModel modelPref={modelPref} onModel={onModel} />
      <SharedEffort modelPref={modelPref} />
    </>
  );
}

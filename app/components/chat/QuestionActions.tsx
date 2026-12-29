"use client";

import { useRef, useState } from "react";
import type { UIMessage } from "ai";
import { formatOf } from "@/lib/attach/format";
import { linksOf } from "@/lib/attach/links";
import type { Attached, QuestionMeta } from "@/lib/attach/types";
import type { Filters } from "@/lib/engine/protocol";
import { addPrompt } from "@/lib/prompts";
import { isThorough } from "@/lib/thorough";
import { useActions } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useWorkspace } from "@/lib/use-workspace";
import { CopyButton } from "../ui/controls";
import { Icon } from "../ui/Icon";

/** The start of the question, cut at a word. */
function nameFor(text: string): string {
  const line = text.trim().split("\n")[0];
  if (line.length <= 40) return line;
  const cut = line.slice(0, 40);
  return (cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut).trim();
}

/** What can be done with a question that was already asked. */
export function QuestionActions({ message, filters, text, pieces, busy }: { message: UIMessage; filters: Filters; text: string; pieces: Attached[]; busy: boolean }) {
  const { edit } = useActions();
  const { vaultId } = useWorkspace();
  const [name, setName] = useState<string | null>(null); // while saving it as a prompt
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState(false);
  const back = useRef(false);

  function startEdit() {
    const { only, format, web, links, vaultId: from } = (message.metadata ?? {}) as Partial<QuestionMeta>;
    const thorough = isThorough(message);
    edit({
      id: message.id, text, links: thorough ? (links ?? []) : linksOf(pieces, from !== vaultId), only: only === true || undefined, format: formatOf(format)?.id, web: web === true || undefined, filters,
      mode: thorough ? "thorough" : "ask",
    });
    announce("Your question is back in the box. The chat stays as it is until you send it.");
  }
  function close() {
    back.current = true;
    setName(null);
    setProblem("");
  }
  function save(e: React.FormEvent) {
    e.preventDefault();
    const wanted = name?.trim();
    if (!wanted) return;
    try {
      const { name: given } = addPrompt(wanted, text);
      announce(`Saved as “${given}”. Type / in the box to use it.`);
    } catch (err) {
      return setProblem((err as Error).message); // written for the person
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
    close();
  }

  if (name !== null)
    return (
      <form className="question-save" onSubmit={save}>
        <input
          className="field"
          autoFocus
          value={name}
          aria-label="Name for this prompt"
          placeholder="Name for this prompt"
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
            e.stopPropagation(); // only this closes, not what's around it
            close();
          }}
        />
        <button type="submit" className="primary-sm" disabled={!name.trim()}>
          Save
        </button>
        <button type="button" className="ghost-sm" onClick={close}>
          Cancel
        </button>
        {problem && <p className="bad" role="alert">{problem}</p>}
      </form>
    );

  return (
    <span className="question-actions">
      <button
        type="button"
        className="foot-btn"
        disabled={busy}
        title={busy ? "Wait until the answer is finished" : "Put it back in the box. The chat stays as it is until you send it."}
        onClick={startEdit}
      >
        <Icon name="pencil" size={13} />
        Edit
      </button>
      {text && <CopyButton text={text} className="foot-btn" />}
      {text && (
        <button
          type="button"
          className="foot-btn"
          title="Keep it, to use again by typing /"
          ref={(el) => {
            if (el && back.current) {
              back.current = false;
              el.focus();
            }
          }}
          onClick={() => setName(nameFor(text))}
        >
          {saved ? "Saved" : "Save as prompt"}
        </button>
      )}
    </span>
  );
}

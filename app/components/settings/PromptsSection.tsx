"use client";

import { useEffect, useRef, useState } from "react";
import { count, plural } from "@/app/lib/format";
import {
  addPrompt,
  BUILT_IN,
  changePrompt,
  LONGEST_NAME,
  movePrompt,
  ownPrompts,
  removePrompt,
  showBuiltIn,
  useSavedPrompts,
  type Prompt,
} from "@/lib/prompts";
import { choosePromptFolder, excludedIn, promptFolderIn, useSettings } from "@/lib/settings";
import { announce } from "@/lib/use-announce";
import { useVaultPrompts } from "@/lib/use-prompts";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { isLeftOut } from "@/lib/vault-browser";
import { Icon, IconButton } from "../ui/Icon";
import { ConfirmButton, Toggle } from "../ui/controls";
import { failure, ResultLine, Row, type Result } from "./parts";
import { useStay, useUnsaved } from "./unsaved";

const SHOWN = 60;
const NEW = "new";

export function PromptsSection() {
  const [editing, setEditing] = useState<string | null>(null);
  const unsaved = useUnsaved();
  // another prompt takes the place of the one being written
  const edit = (id: string | null) => void ((id !== null && unsaved?.current?.()) || setEditing(id));
  return (
    <>
      <h3>Prompts</h3>
      <p className="side-note">Questions you ask more than once. Type / at the start of the message box to choose one.</p>
      <OwnPrompts editing={editing} onEdit={edit} />
      <VaultPrompts />
      <BuiltInPrompts onCopied={edit} />
    </>
  );
}

// ---- the person's own -------------------------------------------------------

function OwnPrompts({ editing, onEdit }: { editing: string | null; onEdit: (id: string | null) => void }) {
  const prompts = ownPrompts(useSavedPrompts());
  const [result, setResult] = useState<Result>(null);
  const block = useRef<HTMLElement>(null);
  /** What to focus once the list has changed, best first: the pressed button moves or goes away. */
  const next = useRef<string[]>([]);

  useEffect(() => {
    const found = next.current.map((s) => block.current?.querySelector<HTMLElement>(`${s}:not(:disabled)`)).find(Boolean);
    next.current = [];
    found?.focus();
  });

  const at = (id: string, button = "edit") => `[data-prompt="${id}"] .prompt-${button}`;
  const run = (work: () => void) => {
    try {
      work();
      setResult(null);
    } catch (err) {
      setResult(failure(err));
    }
  };
  const close = (id: string) => {
    next.current = [at(id), ".prompt-new"];
    onEdit(null);
  };
  const move = (p: Prompt, from: number, by: -1 | 1) =>
    run(() => {
      next.current = by < 0 ? [at(p.id, "up"), at(p.id, "down")] : [at(p.id, "down"), at(p.id, "up")];
      movePrompt(p.id, by);
      announce(`${p.name} is now ${from + by + 1} of ${prompts.length}.`);
    });
  const remove = (p: Prompt, from: number) =>
    run(() => {
      const neighbour = prompts[from + 1] ?? prompts[from - 1];
      next.current = [...(neighbour ? [at(neighbour.id)] : []), ".prompt-new"];
      removePrompt(p.id);
      announce(`${p.name} is deleted.`);
    });

  return (
    <section ref={block} className="set-block" aria-labelledby="own-prompts">
      <div className="prompt-head">
        <strong id="own-prompts">Your prompts</strong>
        <button type="button" className="ghost-sm prompt-new" onClick={() => onEdit(NEW)} disabled={editing === NEW}>
          <Icon name="plus" size={14} />
          New prompt
        </button>
      </div>
      {editing === NEW && <Editor onClose={() => close(NEW)} />}
      {!prompts.length && editing !== NEW && <span className="muted">You have none yet. Write one here, or copy a built-in one and change it.</span>}
      {!!prompts.length && (
        <ul className="prompt-list">
          {prompts.map((p, i) =>
            p.id === editing ? (
              <li key={p.id}>
                <Editor prompt={p} onClose={() => close(p.id)} />
              </li>
            ) : (
              <li key={p.id} data-prompt={p.id} className="prompt-row">
                <Words title={p.name} about={p.text.slice(0, 160)} />
                {prompts.length > 1 && (
                  <>
                    <IconButton icon="down" size={15} className="prompt-up" label={`Move ${p.name} up`} disabled={i === 0} onClick={() => move(p, i, -1)} />
                    <IconButton icon="down" size={15} className="prompt-down" label={`Move ${p.name} down`} disabled={i === prompts.length - 1} onClick={() => move(p, i, 1)} />
                  </>
                )}
                <IconButton icon="pencil" size={15} className="prompt-edit" label={`Change ${p.name}`} onClick={() => onEdit(p.id)} />
                <ConfirmButton className="icon-btn" label={`Delete ${p.name}`} confirm="Delete?" onConfirm={() => remove(p, i)}>
                  <Icon name="trash" size={15} />
                </ConfirmButton>
              </li>
            ),
          )}
        </ul>
      )}
      <ResultLine result={result} />
    </section>
  );
}

function Editor({ prompt, onClose }: { prompt?: Prompt; onClose: () => void }) {
  const [name, setName] = useState(prompt?.name ?? "");
  const [text, setText] = useState(prompt?.text ?? "");
  const [result, setResult] = useState<Result>(null);
  const changed = name !== (prompt?.name ?? "") || text !== (prompt?.text ?? "");
  const form = useRef<HTMLFormElement>(null);
  function stay(): boolean {
    if (!changed) return false;
    setResult({ ok: false, text: "You changed something here. Choose Save or Cancel first." });
    form.current?.scrollIntoView?.({ block: "nearest" });
    return true;
  }
  useStay(stay);

  function save() {
    try {
      if (prompt) changePrompt(prompt.id, name, text);
      else addPrompt(name, text);
      onClose();
    } catch (err) {
      setResult(failure(err));
    }
  }

  return (
    <form
      ref={form}
      className="prompt-form"
      aria-label={prompt ? `Change ${prompt.name}` : "New prompt"}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        e.preventDefault(); // or Settings would close, and take what was typed with it
        if (!stay()) onClose();
      }}
    >
      <label>
        Name
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={LONGEST_NAME} placeholder="For example: Plan my day" autoComplete="off" autoFocus />
      </label>
      <label>
        Prompt
        <textarea className="field" value={text} onChange={(e) => setText(e.target.value)} rows={5} aria-describedby="prompt-hint" />
      </label>
      <p id="prompt-hint" className="muted">
        Write {"{{topic}}"}, or any other word like that, for a blank you fill in each time. {"{{today}}"}, {"{{yesterday}}"}, {"{{week}}"}, {"{{month}}"} and {"{{note}}"} (the note you have open) are filled in for you. [[Note name]] sends that note along.
      </p>
      <ResultLine result={result} />
      <div className="set-actions">
        <button type="button" className="ghost-sm" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="primary-sm">
          Save
        </button>
      </div>
    </form>
  );
}

const Words = ({ title, about }: { title: string; about?: string }) => (
  <span className="lib-text">
    <span className="lib-title">{title}</span>
    {about && <span className="lib-meta">{about}</span>}
  </span>
);

// ---- from the vault ---------------------------------------------------------

function VaultPrompts() {
  const { vaultId } = useWorkspace();
  const settings = useSettings();
  const { notes } = useVault();
  const prompts = useVaultPrompts();
  const [choosing, setChoosing] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  const folder = promptFolderIn(settings, vaultId);

  function choose(path: string | null) {
    choosePromptFolder(vaultId, path);
    setChoosing(false);
    change.current?.focus();
  }
  const problem =
    !folder ? null
    : isLeftOut(folder, excludedIn(settings, vaultId)) ? "You left this folder out, so askvault doesn't read it. Choose another one, or add it back under Vault."
    : !notes ? "Still reading your notes."
    : !prompts.length ? "There are no notes in this folder. It may have been moved, renamed or emptied."
    : null;

  return (
    <>
      <Row
        title={folder ? `From your vault: ${folder}` : "From your vault"}
        hint={folder ? "Every note in this folder is a prompt. Its text is read when you choose it." : "Choose a folder, and every note in it becomes a prompt. You write and change them in Obsidian."}
      >
        <button
          ref={change}
          type="button"
          className="ghost-sm"
          aria-expanded={choosing}
          onClick={() => setChoosing((c) => !c)}
          onKeyDown={(e) => {
            if (!choosing || e.key !== "Escape") return;
            e.preventDefault(); // or all of Settings would close
            setChoosing(false);
          }}
        >
          {folder ? "Change folder" : "Choose folder"}
        </button>
        {folder && (
          <button type="button" className="ghost-sm" onClick={() => choose(null)}>
            Stop using it
          </button>
        )}
      </Row>
      {choosing && <Folders chosen={folder} onChoose={choose} onClose={() => (setChoosing(false), change.current?.focus())} />}
      {!choosing && problem && <p className="set-warning">{problem}</p>}
      {!choosing && !problem && folder && (
        <ul className="prompt-list prompt-vault" aria-label={`Prompts in ${folder}`}>
          {prompts.slice(0, SHOWN).map((p) => (
            <li key={p.id} className="prompt-row">
              <Words title={p.name} about={p.path} />
            </li>
          ))}
          {prompts.length > SHOWN && <li className="muted">And {plural(prompts.length - SHOWN, "more note", "more notes")}. Type / in the message box to find them all.</li>}
        </ul>
      )}
    </>
  );
}

function Folders({ chosen, onChoose, onClose }: { chosen: string | null; onChoose: (path: string) => void; onClose: () => void }) {
  const { vaultId } = useWorkspace();
  const excluded = excludedIn(useSettings(), vaultId);
  const { facets } = useVault();
  const [query, setQuery] = useState("");
  const folders = facets.folders.filter((f) => !isLeftOut(f.path, excluded));
  const q = query.trim().normalize("NFC").toLowerCase();
  const found = folders.filter((f) => f.path.normalize("NFC").toLowerCase().includes(q));
  if (!folders.length) return <p className="side-note">This vault has no folders yet.</p>;
  return (
    <div
      className="prompt-folders"
      role="group"
      aria-label="Folder with prompts"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        e.preventDefault(); // or all of Settings would close
        if (query) setQuery("");
        else onClose();
      }}
    >
      {folders.length > 10 && (
        <input type="search" className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Find in ${count(folders.length)} folders`} aria-label="Find a folder" autoFocus />
      )}
      <ul className="picker-list">
        {found.slice(0, SHOWN).map((f) => (
          <li key={f.path}>
            <button type="button" aria-pressed={f.path === chosen} onClick={() => onChoose(f.path)}>
              <span className="picker-check">{f.path === chosen && <Icon name="check" size={14} />}</span>
              <span className="picker-label">{f.path}</span>
              <span className="count">{plural(f.notes, "note")}</span>
            </button>
          </li>
        ))}
      </ul>
      {!found.length && <p className="picker-empty">No folder matches “{query}”.</p>}
      {found.length > SHOWN && <p className="picker-empty">Type to narrow down {count(found.length - SHOWN)} more.</p>}
    </div>
  );
}

// ---- built in ---------------------------------------------------------------

function BuiltInPrompts({ onCopied }: { onCopied: (id: string) => void }) {
  const { hidden } = useSavedPrompts();
  const unsaved = useUnsaved();
  const [result, setResult] = useState<Result>(null);
  const run = (work: () => void) => {
    try {
      work();
      setResult(null);
    } catch (err) {
      setResult(failure(err));
    }
  };
  return (
    <section className="set-block" aria-labelledby="built-in-prompts">
      <strong id="built-in-prompts">Built in</strong>
      <span className="muted">Switch off the ones you don’t want in the list. Copy one to change it.</span>
      <ResultLine result={result} />
      <ul className="prompt-list prompt-built-in">
        {BUILT_IN.map((p) => (
          <li key={p.id} className="prompt-row">
            <Words title={p.name} about={p.about} />
            <button type="button" className="ghost-sm" aria-label={`Copy to mine: ${p.name}`} onClick={() => !unsaved?.current?.() && run(() => onCopied(addPrompt(p.name, p.text).id))}>
              Copy to mine
            </button>
            <Toggle on={!hidden.includes(p.id)} label={`Show ${p.name}`} onChange={(on) => run(() => showBuiltIn(p.id, on))} />
          </li>
        ))}
      </ul>
    </section>
  );
}

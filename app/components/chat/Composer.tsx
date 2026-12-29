"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { money } from "@/app/lib/format";
import { coversNotes, linkName, type Choice, type Sign } from "@/app/lib/link-menu";
import { filesIn, linksFromFiles } from "@/lib/attach/dropped";
import { keyOf, notesFor, tokenFor, tokensIn } from "@/lib/attach/links";
import type { Scope } from "@/lib/analysis/types";
import type { AnswerFormat, Attached, Linked, Outgoing } from "@/lib/attach/types";
import { findModel, labelFor } from "@/lib/catalog";
import type { MemorySize } from "@/lib/memory/recall";
import { sendCost } from "@/lib/send-cost";
import { startWith, useSettings } from "@/lib/settings";
import type { Filters } from "@/lib/engine/protocol";
import { blanksIn, fillBlanks, type Prompt } from "@/lib/prompts";
import { useActions, type Mode } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useFileDrop } from "@/lib/use-file-drop";
import { useLinked } from "@/lib/use-linked";
import { usePrompts } from "@/lib/use-prompts";
import { useVault } from "@/lib/use-vault";
import type { ChatSize } from "@/lib/usage";
import { useInstead, useWorkspace } from "@/lib/use-workspace";
import { WEB_COMPANY, WEB_PRICE } from "@/lib/web-search";
import { Icon } from "../ui/Icon";
import { Segmented } from "../ui/controls";
import { ripple } from "../ConstellationField";
import { AddMenu, type TypedSign } from "./AddMenu";
import { replaceText, select } from "./edit-box";
import { FilterChips } from "./FilterBar";
import { FormatPicker } from "./FormatPicker";
import { LinkMenu, useLinkMenu } from "./LinkMenu";
import { LinkRow } from "./LinkRow";
import { useMemory } from "@/lib/use-memory";
import { useNoteIndex } from "./NoteLinks";
import { ScopeButton } from "./ScopeButton";
import { SendSize } from "./SendPreview";
import { TokenLayer } from "./TokenLayer";
import { addLinks, linksNow, useQuestion, type Unsent } from "./use-question";

/** What became of a question whose links are read first: that goes on, or it ended without sending while another chat was in front. */
export type Sending = "reading" | "failed" | null;

/** Something put in the box from elsewhere. A new `key` applies it. */
export interface Draft {
  key: number;
  /** Replaces everything in the box. Missing keeps it, and only adds the links. */
  text?: string;
  /** For the row above the box, or with a `token` that is already in `text`. */
  links?: Linked[];
  only?: boolean;
  format?: AnswerFormat;
  web?: boolean;
  /** The question that is being edited. */
  replaces?: string;
}

const NONE: Linked[] = [];
const TAB_IN_BLANKS = "Tab goes to the next blank. Escape, then Tab, leaves the box.";
export const webNote = (searches: number, prices = true) => `Web search is on. The words it searches for can come from your notes. They go to OpenRouter and ${WEB_COMPANY}, a search company. ${prices ? `About ${money(Math.max(0.01, WEB_PRICE))} each time, at` : "At"} most ${searches} times for one answer.`;
const messageOf = (err: unknown, otherwise: string) => (err instanceof Error && err.message ? err.message : otherwise);

export function Composer({
  mode,
  onMode,
  filters,
  onFilters,
  busy,
  active,
  model,
  chatSize,
  memorySize,
  extra,
  draft,
  chatId,
  note,
  unsent,
  web: webBefore,
  onWeb,
  remembers = null,
  onRemembers,
  onUnsent,
  onSending,
  onSend,
  onThorough,
  onStop,
  calm = false,
  asked = false,
}: {
  mode: Mode;
  onMode: (m: Mode) => void;
  filters: Filters;
  onFilters: (f: Filters) => void;
  busy: boolean;
  /** This chat is the one in front. */
  active: boolean;
  /** The model the next question goes to. */
  model: string;
  /** Measures the chat that goes along with the next question, or with one that takes the place of an earlier one. */
  chatSize: (replaces?: string) => ChatSize;
  /** The same for what goes along from the memory. Null while it isn't used. */
  memorySize: (text: string, replaces?: string) => MemorySize | null;
  /** The person's own instructions, which go along as well. */
  extra: string;
  draft: Draft | null;
  /** This chat, which can't be linked to itself. */
  chatId?: string;
  /** The path of the note open in the side panel, for {{note}} in a prompt. */
  note?: string | null;
  /** What was in the box when this chat was closed, and what is in it now. */
  unsent?: Unsent;
  /** Whether the last question in this chat could use the web, or what a new chat starts with. */
  web?: boolean;
  /** Gets the switch as it is, for questions that don't come from the box. */
  onWeb?: (on: boolean) => void;
  /** Whether this chat uses the memory. Null while there is none to use. */
  remembers?: boolean | "locked" | null;
  onRemembers?: (on: boolean) => void;
  onUnsent?: (now: Unsent | null) => void;
  onSending?: (now: Sending) => void;
  onSend: (question: Outgoing) => void;
  /** A question for Thorough. Nothing is read before the person has seen the notes and the price. */
  onThorough: (question: { text: string; scope: Scope; links?: Linked[]; replaces?: string }) => void;
  onStop: () => void;
  /** Drawn anew without the person having asked for it, so the caret isn't taken from anywhere else. */
  calm?: boolean;
  /** Something was asked in this chat already. */
  asked?: boolean;
}) {
  const { engine } = useWorkspace();
  const { facets } = useVault();
  const { openMemory, openSettings } = useActions();
  const { unlock } = useMemory();
  const { starts, prices } = useSettings();
  const { textOf } = usePrompts();
  const idx = useNoteIndex();
  const box = useRef<HTMLTextAreaElement>(null);
  const menuId = useId();
  const thorough = mode === "thorough";
  const without = useInstead() === "no notes";

  const { question, links, change, clear, back } = useQuestion({
    draft, idx, facets, filters, mode, active, unsent, web: webBefore, isNew: !asked, format: starts.format, onUnsent,
    onDraft: (d) => {
      cancel();
      setRefused([]);
      setProblem(null);
      const el = box.current;
      el?.focus();
      if (d.text !== undefined) requestAnimationFrame(() => el?.setSelectionRange(el.value.length, el.value.length));
    },
  });
  useLayoutEffect(() => {
    if (!calm || !document.activeElement || document.activeElement === document.body) box.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it appears
  }, []);
  const { text, only, prompt, format, replaces } = question;
  const keepsToLinks = only && links.length > 0;
  const web = !!question.web && !thorough && !keepsToLinks;
  useEffect(() => onWeb?.(web), [web, onWeb]);
  const linked = useLinked(thorough ? NONE : links, model);
  // what it costs to send, known before it is sent. Not while an answer is written, when the chat still grows
  const isAsking = !thorough && !busy && (!!text.trim() || links.length > 0);
  const chat = useMemo(() => (isAsking ? chatSize(replaces) : null), [isAsking, chatSize, replaces]);
  const remembered = useMemo(() => (isAsking ? memorySize(text.trim(), replaces) : null), [isAsking, memorySize, text, replaces]);
  const { reuse, searches } = useSettings().chat;
  const cost = isAsking ? sendCost({ model, text, linked: linked.tokens, memory: remembered, chat, extra, web, reuse }) : null;

  // ---- what is said under the box, and while sending
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState<string[]>([]); // about files that can't be used
  const [reads, setReads] = useState<"send" | "plan" | null>(null); // what the links are being read for
  const reading = reads !== null;
  const run = useRef(0); // changes when what is being read isn't wanted any more
  const latest = useRef({ busy, active });
  latest.current = { busy, active };
  useEffect(() => () => void run.current++, []);

  const [missed, setMissed] = useState(false); // it wasn't sent, and nobody was looking
  useEffect(() => {
    if (active) setMissed(false);
  }, [active]);
  const sending: Sending = reads === "send" ? "reading" : missed ? "failed" : null;
  useEffect(() => onSending?.(sending), [sending, onSending]);

  function cancel() {
    run.current++;
    setReads(null);
  }
  function notSent(why: string) {
    setProblem(why);
    if (!latest.current.active) setMissed(true);
  }
  /** Reads what is linked, unless it is stopped meanwhile. Problems are shown, and everything stays in the box. */
  async function read<T>(what: "send" | "plan", work: () => Promise<T>, then: (result: T) => void) {
    const mine = ++run.current;
    setReads(what);
    setProblem(null);
    try {
      const result = await work();
      if (mine === run.current) then(result);
    } catch (err) {
      if (mine === run.current) notSent(messageOf(err, "What you linked couldn’t be read. Try again, or remove a link."));
    } finally {
      if (mine === run.current) setReads(null);
    }
  }

  // ---- links and blanks in the text
  const tokens = useMemo(() => tokensIn(text, links), [text, links]);
  const blanks = useMemo(() => (prompt ? blanksIn(text) : []), [text, prompt]);
  const marks = useMemo(() => [...tokens, ...blanks.map((b) => ({ ...b, blank: true }))], [tokens, blanks]);
  const menu = useLinkMenu({ text, tokens, chatId, onChoose: choose });
  const planted = useRef<number | null>(null); // where the sign is that the Add button typed

  function choose(sign: Sign, { does }: Choice) {
    const el = box.current!;
    if (does === "manage prompts") {
      replaceText(el, sign.start, sign.end, "");
      menu.close();
      openSettings("prompts");
    } else if ("prompt" in does) void fillIn(sign, does.prompt);
    else {
      const { link } = does;
      const key = keyOf(link);
      const token = tokenFor(link, idx);
      // two things can have the same name; the second one only shows in the row, so it is clear which is which
      const free = token !== null && !links.some((l) => l.token === token && l.key !== key);
      const next = el.value[sign.end];
      if (free) replaceText(el, sign.start, sign.end, token + (next && /[\s.,;:!?)\]}]/.test(next) ? "" : " "));
      else replaceText(el, sign.start, sign.end, "");
      change((q) => addLinks(q, [free ? { key, link, token } : { key, link }]));
      menu.close();
      announce(`${linkName(link)} linked`);
    }
  }

  async function fillIn(sign: Sign, prompt: Prompt) {
    const el = box.current!;
    const typed = el.value.slice(0, sign.end);
    menu.close();
    try {
      const token = note ? tokenFor({ kind: "note", path: note }, idx) : null;
      const filled = fillBlanks(await textOf(prompt), { today: new Date(), note: token ?? undefined });
      if (!el.isConnected || !el.value.startsWith(typed)) return; // changed while the prompt was read
      replaceText(el, 0, typed.length, filled);
      change({ prompt: true });
      menu.close();
      const [blank] = blanksIn(filled);
      if (blank) select(el, blank);
      announce(blank ? `${prompt.name} is in the box. Fill in ${blank.name}. ${TAB_IN_BLANKS}` : `${prompt.name} is in the box`);
    } catch (err) {
      setProblem(messageOf(err, "This prompt couldn’t be opened. Choose another one."));
    }
  }

  /** For people who don't type the signs: types one for them, and takes it back when nothing is chosen. */
  function openMenu(sign: TypedSign) {
    const el = box.current!;
    if (sign === "/") {
      planted.current = 0; // prompts only open at the start of the box
      return replaceText(el, 0, 0, sign);
    }
    const { selectionStart, selectionEnd, value } = el;
    const start = blanks.some((b) => b.start === selectionStart && b.end === selectionEnd) ? selectionStart : selectionEnd;
    const gap = /\S$/.test(value.slice(0, start)) ? " " : "";
    planted.current = start + gap.length;
    replaceText(el, start, selectionEnd, gap + sign);
  }
  const isPlanted = (sign: Sign | undefined) => !!sign && !sign.query && sign.start === planted.current;
  function dismiss() {
    const sign = menu.menu?.sign;
    menu.dismiss();
    if (isPlanted(sign)) replaceText(box.current!, sign!.start, sign!.end, "");
  }
  function leave() {
    const sign = menu.menu?.sign;
    menu.close();
    // not the way typing does it, which would bring the caret back
    if (isPlanted(sign)) change((q) => ({ text: q.text.slice(0, sign!.start) + q.text.slice(sign!.end) }));
  }

  function remove(link: Linked) {
    cancel();
    const el = box.current!;
    // it can be in the text more than once, and in more than one way
    for (;;) {
      const now = { ...question, text: el.value };
      const found = tokensIn(now.text, linksNow(now, idx, facets)).find((t) => t.key === link.key && t.end > t.start);
      if (!found) break;
      const { start, end } = found;
      const spare = /^$|\s$/.test(now.text.slice(0, start)) && now.text[end] === " " ? 1 : 0;
      replaceText(el, start, end + spare, "");
    }
    menu.close();
    change((q) => ({ chosen: q.chosen.filter((c) => c.token || c.key !== link.key) }));
    setProblem(null);
    el.focus();
    announce(`${linkName(link.link)} removed`);
  }

  function addFiles(files: File[]) {
    if (!files.length) return;
    cancel();
    const { links: added, refused: sentences } = linksFromFiles(files);
    setRefused(sentences);
    setProblem(null);
    if (added.length) {
      change((q) => addLinks(q, added.map((link) => ({ key: keyOf(link), link }))));
      announce(added.length === 1 ? `${linkName(added[0])} added` : `${added.length} files added`);
    }
    box.current?.focus();
  }
  const dropping = useFileDrop(addFiles, active);

  // ---- sending
  function submit({ withoutPictures = false } = {}) {
    const value = text.trim();
    if (!value || reading || busy) return;
    menu.close();
    if (blanks.length) {
      select(box.current!, blanks[0]);
      return setProblem(`Fill in “${blanks[0].name}” first, or delete it.`);
    }
    if (thorough) return plan(value);
    const send = (attached?: Attached[]) => {
      if (latest.current.busy) return;
      onSend({
        text: value,
        ...(attached?.length && { attached }),
        ...(only && attached?.length && { only }),
        ...(format && { format }),
        ...(web && { web }),
        ...(replaces && { replaces }),
      });
      empty();
    };
    if (!links.length) return send();
    void read("send", linked.prepare, (attached) => {
      const seen = withoutPictures || !findModel(model)?.sees ? attached.filter((a) => a.kind !== "picture") : attached;
      if (seen.length < attached.length && !withoutPictures) notSent("Nothing was sent, because this model can’t look at pictures.");
      else if (only && !seen.length) notSent("Nothing you linked is left without the pictures. Untick “Only use what I linked”, or choose another model.");
      else send(seen);
    });
  }

  /** The question is out: the box empties, and the background shows it. */
  function empty() {
    const { left, top, width } = box.current!.getBoundingClientRect();
    ripple(left + width / 2, top);
    clear();
    setProblem(null);
    setRefused([]);
  }

  // ---- Thorough mode
  /** Reads the notes that were linked, or else the ones that look relevant. The list in the side panel has every other choice. */
  function plan(value: string) {
    const ask = (scope: Scope, notes?: Linked[]) => {
      if (latest.current.busy) return;
      onThorough({ text: value, scope, ...(notes && { links: notes }), ...(replaces && { replaces }) });
      empty();
    };
    const notes = links.filter((l) => coversNotes(l.link));
    if (!notes.length) return ask({ kind: "relevant", filters });
    void read(
      "plan",
      () => notesFor(notes, engine, idx),
      (paths) => {
        if (paths.length) ask({ kind: "notes", paths }, notes);
        else setProblem("What you linked has no notes in it. Link something else, or remove it.");
      },
    );
  }

  const leaving = useRef(false);

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    const { selectionStart, selectionEnd } = e.currentTarget;
    if (e.key === "Escape") {
      if (menu.menu) dismiss();
      else if (reading) stopReading();
      else return void (leaving.current = true); // from here Tab leaves the box, also with blanks in it
      e.preventDefault();
    } else if (menu.key(e)) e.preventDefault();
    else if (e.key === "Tab" && blanks.length && !leaving.current && !(e.metaKey || e.ctrlKey || e.altKey)) {
      e.preventDefault();
      const next = e.shiftKey ? (blanks.filter((b) => b.start < selectionStart).at(-1) ?? blanks.at(-1)!) : (blanks.find((b) => b.start >= selectionEnd) ?? blanks[0]);
      select(e.currentTarget, next);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }
  function stopReading() {
    cancel();
    announce("Stopped. Nothing was sent.");
    box.current?.focus();
  }

  const unused = thorough && links.some((l) => !coversNotes(l.link));
  const broken = links.flatMap((l) => linked.read.get(l.key)?.problem ?? []);
  const said = problem && (broken.includes(problem) ? "Nothing was sent. Remove what can’t be read, or try again." : problem);
  const lines = [...refused, ...broken, ...(said ? [said] : [])];

  return (
    <form
      className={`composer ${thorough ? "thorough" : ""} ${busy || reading ? "working" : ""} ${dropping ? "dropping" : ""}`}
      aria-label={thorough ? "Message in Thorough" : "Message"}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {menu.menu && <LinkMenu id={menuId} menu={menu.menu} at={menu.at} onActive={menu.setActive} onChoose={menu.choose} />}
      {replaces && (
        <div className="composer-editing">
          <Icon name="pencil" size={14} />
          <span>Editing an earlier question. Sending it replaces everything after it.</span>
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              cancel();
              setProblem(null);
              const was = back();
              if (was) {
                onFilters(was.filters);
                onMode(was.mode);
              }
              box.current?.focus();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      <FilterChips filters={filters} onChange={onFilters} />
      <LinkRow
        links={links}
        read={linked.read}
        onRemove={remove}
        onMore={({ key }) => {
          cancel();
          change((q) => ({ more: new Set(q.more.has(key) ? [...q.more].filter((k) => k !== key) : [...q.more, key]) }));
        }}
      />
      <div className="composer-text">
        <TokenLayer text={text} marks={marks} />
        <textarea
          ref={box}
          value={text}
          rows={1}
          readOnly={reading}
          role="combobox"
          aria-expanded={!!menu.menu}
          aria-controls={menu.menu ? menuId : undefined}
          aria-activedescendant={menu.choices.length ? `${menuId}-${menu.at}` : undefined}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-label={thorough ? "What do you want to find out?" : "Ask your notes"}
          placeholder={thorough ? "What should every note be read for? [[ links a note" : asked ? "Ask what comes next" : without ? "Ask anything" : "Ask anything about your notes"}
          onChange={(e) => {
            const { value } = e.target;
            change((q) => ({ text: value, prompt: q.prompt && value !== "" }));
            setProblem(null);
            leaving.current = false;
            // half a character isn't a search yet
            if (!(e.nativeEvent as InputEvent).isComposing) menu.typed(e.target);
          }}
          onCompositionEnd={(e) => menu.typed(e.currentTarget)}
          onSelect={(e) => menu.moved(e.currentTarget)}
          onBlur={leave}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const files = filesIn(e.clipboardData);
            if (!files.length) return;
            e.preventDefault();
            addFiles(files);
          }}
        />
      </div>
      {lines.length > 0 && (
        <ul className="composer-problems" role="alert">
          {lines.map((line, i) => (
            <li key={`${i} ${line}`}>{line}</li>
          ))}
        </ul>
      )}
      {!thorough && linked.blind && (
        <div className="composer-blind">
          <Icon name="warning" size={15} />
          <span>{labelFor(model)} can’t look at pictures.</span>
          <button type="button" className="ghost-sm" onClick={() => openSettings("models")}>
            Choose another model
          </button>
          <button
            type="button"
            className="ghost-sm"
            disabled={!text.trim() || busy || reading}
            onClick={() => {
              box.current?.focus(); // this button goes away
              submit({ withoutPictures: true });
            }}
          >
            Send without the pictures
          </button>
        </div>
      )}
      {thorough && (
        <div className="composer-scope">
          <span className="composer-note">Reads every chosen note in full. You see the notes{prices && " and the cost"} before anything is sent.</span>
          {unused && <span className="composer-note">Thorough reads notes only, so the pictures, files, chats and reports you linked aren’t used.</span>}
        </div>
      )}
      {web && !starts.web && (
        <div className="composer-scope">
          <span className="composer-note">
            {webNote(searches, prices)}{" "}
            <button type="button" className="text-btn" onClick={() => startWith({ web: true })}>
              Start every chat with it
            </button>
          </span>
        </div>
      )}
      {!thorough && links.length > 0 && (
        <div className="composer-links">
          <label>
            <input type="checkbox" checked={only} onChange={(e) => (change({ only: e.target.checked }), setProblem(null))} />
            Only use what I linked
          </label>
        </div>
      )}
      <div className="composer-bar">
        {!without && (
          <Segmented
            label="How to answer"
            value={mode}
            onChange={(m) => {
              cancel();
              setProblem(null);
              onMode(m);
            }}
            options={[
              { id: "ask", label: "Ask", icon: "chat", hint: "Answers from the parts of your notes that fit. Says so when a closer read would help" },
              { id: "thorough", label: "Thorough", icon: "books", hint: "Reads every note you choose in full, and writes a report" },
            ]}
          />
        )}
        <AddMenu disabled={reading} onSign={(sign) => setTimeout(() => openMenu(sign))} onFiles={addFiles} />
        {!without && <ScopeButton filters={filters} onlyLinked={keepsToLinks && !thorough} onChange={onFilters} />}
        {!thorough && (
          <button
            type="button"
            className={`tool-btn ${web ? "on" : ""}`}
            aria-pressed={web}
            disabled={keepsToLinks}
            title={keepsToLinks ? "Off, because the answer may only use what you linked" : web ? "Stop searching the web" : "Let the assistant search the web too"}
            onClick={() => {
              cancel(); // it was still being read, with the switch as it was
              change({ web: !web });
            }}
          >
            <Icon name="globe" size={15} />
            <span>Web</span>
          </button>
        )}
        {remembers === "locked" && !thorough && (
          <button type="button" className="tool-btn" title="Your memory is locked. Give your passphrase to use it in your chats" onClick={() => (unlock ? unlock() : openMemory())}>
            <Icon name="lock" size={15} />
            <span>
              Memory<span className="visually-hidden"> is locked</span>
            </span>
          </button>
        )}
        {typeof remembers === "boolean" && !thorough && (
          <button
            type="button"
            className={`tool-btn ${remembers ? "on" : ""}`}
            aria-pressed={remembers}
            title={remembers ? "Keep your memory out of this chat, and learn nothing from it" : "Use your memory in this chat again"}
            onClick={() => onRemembers?.(!remembers)}
          >
            <Icon name="memory" size={15} />
            <span>Memory</span>
          </button>
        )}
        {!thorough && <FormatPicker value={format} onChange={(f) => change({ format: f })} />}
        <div className="composer-end">
          <span className={`composer-hint ${reading ? "on" : ""}`} role="status">
            {reading ? "Reading what you linked" : blanks.length || !cost ? <span aria-hidden>{blanks.length ? "Tab for the next blank, Escape to leave" : "Shift + Enter for a new line"}</span> : null}
          </span>
          {cost && !reading && !blanks.length && <SendSize links={links} linked={linked} cost={cost} model={model} only={keepsToLinks} />}
          {reading ? (
            <button type="button" className="send" onClick={stopReading} aria-label="Stop reading" title="Stop reading">
              <Icon name="stop" size={18} />
            </button>
          ) : (
            busy && (
              <button type="button" className="send" onClick={onStop} aria-label="Stop the answer" title="Stop the answer">
                <Icon name="stop" size={18} />
              </button>
            )
          )}
          {!busy && !reading && (
            <button type="submit" className="send" disabled={!text.trim()} aria-label={thorough ? "Find the notes to read" : "Send"} title={thorough ? "Find the notes to read" : "Send"}>
              <Icon name="send" size={18} />
            </button>
          )}
        </div>
      </div>
      {dropping && (
        <div className="composer-drop" aria-hidden>
          <Icon name="clip" size={18} />
          Drop to add to your question
        </div>
      )}
    </form>
  );
}

"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { count, fileName } from "@/app/lib/format";
import { choicesOf, menuAt, partsIn, sayMenu, signsAt, type Choice, type Menu, type NoteParts, type Sign, type Sources } from "@/app/lib/link-menu";
import { listChats } from "@/lib/chats";
import { useHidden } from "@/lib/hidden";
import type { Engine } from "@/lib/engine/protocol";
import { excludedIn, useSettings } from "@/lib/settings";
import { announce } from "@/lib/use-announce";
import { usePrompts } from "@/lib/use-prompts";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { isLeftOut } from "@/lib/vault-browser";
import { Icon } from "../ui/Icon";
import { useNoteIndex } from "./NoteLinks";

type Range = { start: number; end: number };
type Library = Pick<Sources, "files" | "chats" | "reports">;
const NOTHING: Library = { files: [], chats: [], reports: [] };
const NOT_YET: { any: boolean; path: string | null } = { any: false, path: null };

/** Opens and steers the list. The caret stays in the box all along. */
export function useLinkMenu({ text, tokens, chatId, onChoose }: { text: string; tokens: Range[]; chatId?: string; onChoose: (sign: Sign, choice: Choice) => void }) {
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const dismissed = useRef<number[]>([]); // the signs that were there when Escape was pressed
  useEffect(() => {
    if (!text) dismissed.current = []; // sent, or cleared in another way than by typing
  }, [text]);
  const { sources, look } = useSources(caret !== null, chatId);
  const menu = useMemo(() => (caret === null ? null : menuAt(text, caret, tokens, sources, dismissed.current)), [text, caret, tokens, sources]);
  // also when nothing fits yet, because a chat or a file may
  const any = caret !== null && signsAt(text, caret, tokens).some((s) => s.kind === "any");
  useEffect(() => look(any, menu?.reading), [look, any, menu]);

  const choices = choicesOf(menu);
  // by name, because chats and files can still come in above it
  const at = Math.max(0, choices.findIndex((c) => c.id === active));
  const close = () => setCaret(null);

  const summary = menu && sayMenu(menu);
  useEffect(() => {
    if (!summary) return;
    const timer = setTimeout(() => announce(summary), 400);
    return () => clearTimeout(timer);
  }, [summary]);

  return {
    menu,
    choices,
    at,
    close,
    setActive,
    choose: (choice: Choice) => menu && onChoose(menu.sign, choice),
    /** After typing. */
    typed(box: HTMLTextAreaElement) {
      const signs = signsAt(box.value, box.selectionStart);
      dismissed.current = dismissed.current.filter((d) => signs.some((s) => s.start === d));
      setActive(null);
      setCaret(signs.some((s) => !dismissed.current.includes(s.start)) && box.selectionStart === box.selectionEnd ? box.selectionStart : null);
    },
    /** After the caret moved in another way. The list never opens then, it only follows or closes. */
    moved(box: HTMLTextAreaElement) {
      if (caret === null || (box.selectionStart === caret && box.selectionEnd === caret)) return;
      const same = box.selectionStart === box.selectionEnd && signsAt(box.value, box.selectionStart).some((s) => s.start === menu?.sign.start);
      setCaret(same ? box.selectionStart : null);
    },
    dismiss() {
      if (caret !== null) dismissed.current = signsAt(text, caret, tokens).map((s) => s.start);
      close();
    },
    /** True when the key was for the list. */
    key(e: React.KeyboardEvent): boolean {
      if (!menu || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false;
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step && e.key !== "Enter" && e.key !== "Tab") return false;
      // while headings are still being read there is nothing to choose, but Enter must not send either
      if (step && choices.length) setActive(choices[(at + step + choices.length) % choices.length].id);
      else if (choices.length) onChoose(menu.sign, choices[at]);
      return true;
    },
  };
}

/** What the list can offer. Chats, reports, pictures and PDFs are looked up each time it opens. */
function useSources(open: boolean, chatId: string | undefined) {
  const { engine, files, analysis, vaultId } = useWorkspace();
  const { notes, facets } = useVault();
  const idx = useNoteIndex();
  const { prompts } = usePrompts();
  const { isOut } = useHidden();
  const excluded = excludedIn(useSettings(), vaultId);
  const [library, setLibrary] = useState(NOTHING);
  const [read, setRead] = useState<{ path: string; parts: NoteParts } | null>(null);
  const [wanted, setWanted] = useState(NOT_YET);

  // everything is looked up again the next time, because it may have changed
  useEffect(() => {
    if (!open) setWanted(NOT_YET);
  }, [open]);

  useEffect(() => {
    if (!wanted.any) return;
    let live = true;
    const add = (part: Partial<Library>) => live && setLibrary((l) => ({ ...l, ...part }));
    // one that fails is missing from the list, and the others still show
    files.list().then((all) => add({ files: all }), () => {});
    listChats().then((all) => add({ chats: all.filter((c) => c.id !== chatId && !isOut("chat", c.id)).map(({ id, title, updatedAt }) => ({ id, title, updatedAt })) }), () => {});
    analysis.list().then((all) => add({ reports: all.filter((r) => r.markdown && !isOut("report", r.id)).map(({ id, title, createdAt }) => ({ id, title, createdAt })) }), () => {});
    return () => {
      live = false;
    };
  }, [wanted.any, files, analysis, chatId, isOut]);

  const { path } = wanted;
  useEffect(() => {
    if (!path) return setRead(null);
    let live = true;
    readParts(engine, path).then((parts) => live && setRead({ path, parts }), () => live && setRead({ path, parts: { headings: [], blocks: [] } }));
    return () => {
      live = false;
    };
  }, [path, engine]);

  const sources = useMemo((): Sources => {
    // the engine hears about a folder that was left out a moment later than this
    const seen = <T,>(all: T[], pathOf: (x: T) => string) => (excluded.length ? all.filter((x) => !isLeftOut(pathOf(x), excluded)) : all);
    return {
      notes: open ? [...seen(notes ?? [], (n) => n.path)].sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0)) : [],
      facets: { ...facets, folders: seen(facets.folders, (f) => f.path) },
      files: seen(library.files, (f) => f.path),
      chats: library.chats,
      reports: library.reports,
      prompts,
      idx,
      parts: (p) => (read?.path === p ? read.parts : null),
    };
  }, [open, notes, facets, library, prompts, idx, excluded, read]);

  /** Starts to look up what the list turns out to need. */
  const look = useCallback((any: boolean, path: string | undefined) => {
    setWanted((w) => {
      const next = { any: w.any || any, path: path ?? w.path };
      return next.any === w.any && next.path === w.path ? w : next;
    });
  }, []);
  return { sources, look };
}

async function readParts(engine: Engine, path: string): Promise<NoteParts> {
  const first = await engine.readNote(path);
  const rest = await Promise.all(Array.from({ length: first.pages - 1 }, (_, i) => engine.readNote(path, { page: i + 2 })));
  return partsIn([first, ...rest].map((p) => p.content).join(""));
}

const GAP = 8;
const LEAST = 190;
const MOST = 380;

/** Above the box, and never higher than the space there is. In a low window it covers the top of the box. */
function place(el: HTMLElement) {
  const box = el.parentElement!.getBoundingClientRect();
  const top = el.closest(".view")?.getBoundingClientRect().top ?? 0;
  const room = box.top - top - 2 * GAP;
  const height = Math.min(MOST, Math.max(room, Math.min(LEAST, box.bottom - top - 2 * GAP)));
  el.style.maxHeight = `${height}px`;
  el.style.bottom = `calc(100% + ${GAP - Math.max(0, height - Math.max(0, room))}px)`;
}

export function LinkMenu({ id, menu, at, onActive, onChoose }: { id: string; menu: Menu; at: number; onActive: (id: string) => void; onChoose: (c: Choice) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) place(ref.current);
  });
  useEffect(() => {
    const again = () => ref.current && place(ref.current);
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, []);
  const chosen = choicesOf(menu)[at]?.id;
  useLayoutEffect(() => {
    ref.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [chosen]);

  let n = 0;
  return (
    // a press here must not take the caret out of the box
    <div ref={ref} className="link-menu" onMouseDown={(e) => e.preventDefault()}>
      <div id={id} role="listbox" aria-label={menu.sign.kind === "prompt" ? "Prompts" : "What to link"}>
        {menu.reading && <p className="picker-empty">Reading {fileName(menu.reading)}</p>}
        {menu.groups.map((g) => (
          <div key={g.title} role="group" aria-label={g.title}>
            <div className="side-head" aria-hidden>
              {g.title}
            </div>
            {g.choices.map((c) => {
              const i = n++;
              return (
                <div
                  key={c.id}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === at}
                  className="command-item"
                  onPointerMove={() => i !== at && onActive(c.id)}
                  onClick={() => onChoose(c)}
                >
                  <Icon name={c.icon} />
                  <span className="list-main">{c.label}</span>
                  {c.hint && <span className="list-side">{c.hint}</span>}
                </div>
              );
            })}
            {g.more > 0 && (
              <div className="link-menu-more" aria-hidden>
                {count(g.more)} more. Keep typing to narrow them down.
              </div>
            )}
          </div>
        ))}
      </div>
      {menu.sign.kind === "any" && !menu.sign.query && (
        <footer aria-hidden>
          Type to search. <kbd>[[</kbd> lists all notes, <kbd>#</kbd> all tags.
        </footer>
      )}
    </div>
  );
}

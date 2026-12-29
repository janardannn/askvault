"use client";

import { useDeferredValue, useId, useMemo, useRef, useState } from "react";
import { findChats, findNotes, findReports, useInNotes } from "@/app/lib/find";
import { ago, folderOf, shortDate } from "@/app/lib/format";
import type { Link } from "@/lib/attach/types";
import { useAccount } from "@/lib/use-account";
import { useActions } from "@/lib/use-actions";
import { useLayer } from "@/lib/use-layer";
import type { Library } from "@/lib/use-library";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { sectionsFor } from "../settings/sections";
import { Icon, type IconName } from "../ui/Icon";
import { useAdd } from "./use-add";

export interface Command {
  label: string;
  icon: IconName;
  hint?: string;
  run: () => void;
}

interface Item extends Command {
  id: string;
  /** For a note, or a part of one: what Alt + Enter adds to the question. */
  link?: Link;
}

export function CommandMenu({ library, commands, onClose }: { library: Library; commands: Command[]; onClose: () => void }) {
  const { engine } = useWorkspace();
  const { notes } = useVault();
  const actions = useActions();
  const { owner } = useAccount().me;
  const add = useAdd();
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [active, setActive] = useState(0);
  const inside = useInNotes(engine, q, 6);
  const box = useRef<HTMLDivElement>(null);
  const list = useId();
  useLayer(box, { onClose, trap: true });

  const groups = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const matching = (c: Command) => terms.every((t) => `${c.label} ${c.hint ?? ""}`.toLowerCase().includes(t));
    const settings = sectionsFor(owner).map((s): Command => ({
      label: `Settings: ${s.label}`,
      icon: s.icon,
      hint: s.about,
      run: () => actions.openSettings(s.id),
    }));
    const recent = [...(notes ?? [])].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, 5);
    const chats = q ? findChats(library.chats ?? [], q, 6, library.reports ?? []) : (library.chats ?? []).slice(0, 4);
    const reports = q ? findReports(library.reports ?? [], q, 5) : (library.reports ?? []).slice(0, 3);
    const all: { title: string; items: Omit<Item, "id">[] }[] = [
      {
        title: q ? "Notes" : "Recently edited notes",
        items: (q ? findNotes(notes ?? [], q, 8) : recent).map((n) => ({
          link: { kind: "note", path: n.path }, label: n.title, icon: "note", hint: folderOf(n.path) || shortDate(n.date), run: () => actions.openNote({ path: n.path }),
        })),
      },
      {
        title: "Inside notes",
        items: inside.map((h) => ({
          link: { kind: "note", path: h.path, heading: h.heading || undefined },
          label: h.heading.split(" > ").pop() || h.path, icon: "search", hint: `${h.path}, line ${h.startLine}`,
          run: () => actions.openNote({ path: h.path, startLine: h.startLine, endLine: h.endLine, heading: h.heading }),
        })),
      },
      { title: "Chats", items: chats.map((c) => ({ label: c.title, icon: "chat", hint: ago(c.updatedAt), run: () => actions.openChat(c.id) })) },
      { title: "Reports", items: reports.map((r) => ({ label: r.title, icon: "report", hint: ago(r.createdAt), run: () => actions.openReport(r.id) })) },
      { title: "Settings", items: q ? settings.filter(matching) : settings },
    ];
    const act = { title: "Actions", items: commands.filter(matching) };
    // with nothing typed, what you can do is the most useful thing to see first
    const ordered = q ? [...all, act] : [act, ...all];
    let n = 0;
    return ordered
      .filter((g) => g.items.length)
      .map((g) => ({ title: g.title, items: g.items.map((c): Item => ({ ...c, id: `${list}-${n++}` })) }));
  }, [q, notes, library.chats, library.reports, inside, commands, actions, owner, list]);

  const items = groups.flatMap((g) => g.items);
  const at = Math.min(active, Math.max(0, items.length - 1));

  function choose(item: Item, toQuestion = false) {
    onClose();
    if (toQuestion && item.link) return add(item.link, item.label);
    item.run();
    // an opened note takes the focus, so it can be read and scrolled from the keyboard
    if (item.link) requestAnimationFrame(() => document.querySelector<HTMLElement>(".preview-body")?.focus());
  }
  function move(to: number) {
    const next = (to + items.length) % items.length;
    setActive(next);
    document.getElementById(items[next]?.id)?.scrollIntoView({ block: "nearest" });
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing || !items.length) return;
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Enter") choose(items[at], e.altKey);
    else return;
    e.preventDefault();
  }

  return (
    <div className="backdrop backdrop-top" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="dialog command" role="dialog" aria-modal="true" aria-label="Search and commands">
        <div className="command-box">
          <Icon name="search" size={18} />
          <input
            data-autofocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded
            aria-controls={list}
            aria-activedescendant={items[at]?.id}
            aria-autocomplete="list"
            aria-label="Search notes, chats, reports, settings and actions"
            aria-description="Alt and Enter adds the chosen note to your question"
            placeholder="Find a note, chat, report, setting or action"
            spellCheck={false}
          />
        </div>
        <div className="command-list" id={list} role="listbox" aria-label="Results">
          {!items.length && <p className="picker-empty">Nothing matches “{query}”.</p>}
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <div className="side-head" aria-hidden>
                {g.title}
              </div>
              {g.items.map((item) => (
                <div
                  key={item.id}
                  id={item.id}
                  role="option"
                  aria-selected={item === items[at]}
                  className="command-item"
                  onPointerMove={() => items[at] !== item && setActive(items.indexOf(item))}
                  onClick={() => choose(item)}
                >
                  <Icon name={item.icon} />
                  <span className="list-main">{item.label}</span>
                  {item.hint && <span className="list-side">{item.hint}</span>}
                  {item.link && (
                    // for a mouse or a finger. The keyboard has Alt + Enter
                    <span
                      className="command-add"
                      aria-hidden
                      onClick={(e) => {
                        e.stopPropagation();
                        choose(item, true);
                      }}
                    >
                      Add to question
                    </span>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
        <footer className="command-foot" aria-hidden>
          <span><kbd>↑</kbd> <kbd>↓</kbd> to move</span>
          <span><kbd>Enter</kbd> to open</span>
          <span><kbd>{/Mac/.test(navigator.userAgent) ? "⌥" : "Alt"}</kbd> <kbd>Enter</kbd> to add a note to your question</span>
          <span><kbd>Esc</kbd> to close</span>
        </footer>
      </div>
    </div>
  );
}

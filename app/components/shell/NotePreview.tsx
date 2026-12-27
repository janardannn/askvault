"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { fileName, folderOf, plural, shortDate } from "@/app/lib/format";
import { partsIn } from "@/app/lib/link-menu";
import { obsidianHref } from "@/app/lib/note-index";
import type { RelatedNote } from "@/lib/engine/protocol";
import { useActions, type NoteTarget } from "@/lib/use-actions";
import { useNote } from "@/lib/use-note";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { blankFrontmatter, rehypeLines } from "../chat/markdown-plugins";
import { Markdown } from "../chat/Markdown";
import { CopyButton, Empty, Loading, Segmented } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Popover";
import { AddNote } from "./AddNote";
import { AddSelection, usePicked } from "./AddSelection";
import { linesText, rehypeSource } from "./note-lines";
import { useAdd } from "./use-add";

export type PreviewStyle = "reading" | "source";

/** A heading without the Markdown around it, for comparing. */
const plain = (s: string) =>
  s.replace(/\[\[(?:[^[\]|]*\|)?([^[\]]*)\]\]/g, "$1").replace(/(^|\s)#+\s*$/, "").replace(/[*_`[\]]/g, "").trim().normalize("NFC").toLowerCase();

/** The line a heading or a block is on. `heading` may be a trail, "Project > Decisions" or "Project#Decisions", and a block starts with "^". */
function lineOf(text: string, heading: string): number | undefined {
  const lines = text.split("\n");
  if (heading.startsWith("^")) {
    const at = lines.findIndex((l) => ` ${l.trimEnd()}`.endsWith(` ${heading}`));
    return at < 0 ? undefined : at + 1;
  }
  const headings: { trail: string; name: string; line: number }[] = [];
  const above: string[] = [];
  let code = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) code = !code;
    const m = code ? null : /^ {0,3}(#{1,6})\s+(.*)/.exec(l);
    if (!m) return;
    above.length = m[1].length - 1;
    above.push(plain(m[2]));
    headings.push({ trail: above.filter(Boolean).join(" > "), name: above.at(-1)!, line: i + 1 });
  });
  const last = (mark: string) => plain(heading.split(mark).pop()!);
  const found =
    headings.find((h) => h.trail === plain(heading)) ?? headings.find((h) => h.name === last(" > ")) ?? headings.find((h) => h.name === last("#"));
  return found?.line;
}

/** Every section, by its own name when the note has only one of that name, or else with the headings above it. */
function sectionsIn(text: string): { heading: string; trail: string[] }[] {
  const trails = partsIn(text).headings.map((h) => h.split(" > "));
  const uses = new Map<string, number>();
  for (const t of trails) uses.set(plain(t.at(-1)!), (uses.get(plain(t.at(-1)!)) ?? 0) + 1);
  return trails.map((trail) => ({ trail, heading: uses.get(plain(trail.at(-1)!)) === 1 ? trail.at(-1)! : trail.join(" > ") }));
}

export function NotePreview({
  target,
  style,
  onStyle,
}: {
  target: NoteTarget;
  style: PreviewStyle;
  onStyle: (s: PreviewStyle) => void;
}) {
  const { engine } = useWorkspace();
  const { notes, label } = useVault();
  const { setFilters, openNote } = useActions();
  const add = useAdd();
  const meta = notes?.find((n) => n.path === target.path);
  const name = meta?.title ?? fileName(target.path);
  const { note, error, more } = useNote(engine, target.path, target.startLine, meta?.modifiedAt ?? "");

  const text = note?.text ?? "";
  const start = target.startLine ?? (target.heading ? lineOf(text, target.heading) : undefined);
  const end = target.endLine ?? start;

  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el || !note) return;
    const mark = start && el.querySelector(".hl, .hl-line");
    el.scrollTop = mark ? el.scrollTop + mark.getBoundingClientRect().top - el.getBoundingClientRect().top - 56 : 0;
    // `target` changes on every request, so choosing the same place again scrolls back to it
  }, [target, note, start, style]);

  const picked = usePicked(body, text, style);
  function askAboutPicked() {
    if (!picked) return;
    const { startLine, endLine, text: selected } = picked;
    add({ kind: "lines", path: target.path, startLine, endLine, text: selected }, `${name}, ${linesText(picked)},`);
    window.getSelection()?.removeAllRanges();
  }

  const folder = folderOf(target.path);
  const sections = useMemo(() => sectionsIn(text), [text]);
  return (
    <div className="preview">
      <header className="preview-head">
        <h3>{name}</h3>
        <p className="preview-path">{target.path}</p>
        {meta && (
          <p className="preview-meta">
            {shortDate(meta.date)}, edited {shortDate(meta.modifiedAt)}, {meta.sizeKB} KB
          </p>
        )}
        {!!meta?.tags.length && <p className="preview-tags">{meta.tags.map((t) => <span key={t}>#{t}</span>)}</p>}
        <div className="preview-actions">
          <button type="button" className="primary-sm" onClick={() => add({ kind: "note", path: target.path }, name)}>
            Ask about this note
          </button>
          {sections.length > 0 && (
            <Popover label="Sections of this note" button="Ask about a section" className="section-picker">
              {(close) => (
                <ul className="picker-list">
                  {sections.map(({ heading, trail }) => (
                    <li key={heading}>
                      <button
                        type="button"
                        title={trail.join(" > ")}
                        style={{ paddingLeft: 8 + (trail.length - 1) * 12 }}
                        onClick={() => {
                          close();
                          add({ kind: "note", path: target.path, heading }, `${name}, ${trail.at(-1)},`);
                        }}
                      >
                        <span className="picker-label">{trail.at(-1)}</span>
                      </button>
                    </li>
                  ))}
                  {note && note.page < note.pages && <li className="picker-note">Only the first part of this note is open. Show more of it to see later sections.</li>}
                </ul>
              )}
            </Popover>
          )}
          <a className="ghost-sm" href={obsidianHref(label, target.path)}>
            <Icon name="external" size={14} />
            Open in Obsidian
          </a>
          <CopyButton text={target.path} label="Copy path" />
          {folder && (
            <button type="button" className="ghost-sm" onClick={() => setFilters({ folder })} title={`Search only in ${folder}`}>
              Search this folder
            </button>
          )}
        </div>
      </header>

      <div className="preview-bar">
        {picked ? (
          <button type="button" className="text-btn preview-picked" onMouseDown={(e) => e.preventDefault()} onClick={askAboutPicked}>
            Ask about {linesText(picked)}
          </button>
        ) : start ? (
          <span className="preview-where">
            <Icon name="quote" size={14} />
            {end && end > start ? `Lines ${start} to ${end}` : `Line ${start}`}
          </span>
        ) : (
          <span className="preview-where">Whole note</span>
        )}
        <Segmented
          label="Show the note as"
          value={style}
          onChange={onStyle}
          options={[
            { id: "reading", label: "Reading" },
            { id: "source", label: "Source", hint: "The plain text, with line numbers" },
          ]}
        />
      </div>

      <div className="preview-body" ref={body} tabIndex={-1}>
        {error ? (
          <Empty title="This note can’t be opened">{error}</Empty>
        ) : !note ? (
          <Loading label="Opening the note" />
        ) : !text.trim() ? (
          <Empty title="This note is empty" />
        ) : style === "reading" ? (
          <Reading text={text} start={start} end={end} />
        ) : (
          <Source text={text} start={start} end={end} />
        )}
        {note && note.page < note.pages && (
          <button type="button" className="ghost-sm preview-more" onClick={more}>
            Show more ({plural(note.pages - note.page, "part")} left)
          </button>
        )}
        {picked && <AddSelection picked={picked} onAdd={askAboutPicked} />}
      </div>
      <Related path={target.path} onOpen={openNote} />
    </div>
  );
}

function Reading({ text, start, end }: { text: string; start?: number; end?: number }) {
  // the lines go on first, while every node still has its position
  const plugins = useMemo(() => [rehypeSource, ...(start && end ? [() => rehypeLines(start, end)] : [])], [start, end]);
  return (
    <Markdown className="note-text" plugins={plugins}>
      {blankFrontmatter(text)}
    </Markdown>
  );
}

const Source = memo(function Source({ text, start = 0, end = 0 }: { text: string; start?: number; end?: number }) {
  return (
    <ol className="source-lines">
      {text.split("\n").map((line, i) => (
        <li key={i} data-line={i + 1} data-end={i + 1} className={i + 1 >= start && i + 1 <= end ? "hl" : undefined}>
          {line}
        </li>
      ))}
    </ol>
  );
});

const WHY: Record<RelatedNote["why"], string> = {
  "links to": "This note links to it",
  "linked from": "Links to this note",
  similar: "Similar",
};

function Related({ path, onOpen }: { path: string; onOpen: (n: NoteTarget) => void }) {
  const { engine } = useWorkspace();
  const [found, setFound] = useState<{ path: string; list: RelatedNote[] } | null>(null);
  useEffect(() => {
    let live = true;
    engine.related(path, 8).then((list) => live && setFound({ path, list }), () => live && setFound({ path, list: [] }));
    return () => {
      live = false;
    };
  }, [engine, path]);
  if (found?.path !== path || !found.list.length) return null;
  return (
    <details className="related" open>
      <summary>
        <Icon name="right" size={13} />
        Related notes <span className="count">{found.list.length}</span>
      </summary>
      <ul>
        {found.list.map((r) => (
          <li key={r.path} className="note-item">
            <button type="button" className="note-row" title={r.path} onClick={() => onOpen({ path: r.path })}>
              <Icon name="note" size={14} />
              <span className="lib-title">{r.title}</span>
              <span className="lib-meta">{WHY[r.why]}</span>
            </button>
            <AddNote path={r.path} title={r.title} />
          </li>
        ))}
      </ul>
    </details>
  );
}

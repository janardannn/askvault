"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fileName, folderOf, plural, shortDate } from "@/app/lib/format";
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

export type PreviewStyle = "reading" | "source";

/** The line a heading is on. `heading` may be a trail, "Project > Decisions". */
function headingLine(text: string, heading: string): number | undefined {
  const last = heading.split(" > ").pop()!.trim().toLowerCase();
  const plain = (l: string) => l.replace(/^#+\s*/, "").replace(/[*_`[\]]/g, "").trim().toLowerCase();
  const at = text.split("\n").findIndex((l) => /^#+\s/.test(l) && plain(l) === last.replace(/[*_`[\]]/g, ""));
  return at < 0 ? undefined : at + 1;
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
  const { draft, setFilters, openNote } = useActions();
  const meta = notes?.find((n) => n.path === target.path);
  const { note, error, more } = useNote(engine, target.path, target.startLine, meta?.modifiedAt ?? "");

  const text = note?.text ?? "";
  const start = target.startLine ?? (target.heading ? headingLine(text, target.heading) : undefined);
  const end = target.endLine ?? start;

  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el || !note) return;
    const mark = start && el.querySelector(".hl, .hl-line");
    el.scrollTop = mark ? el.scrollTop + mark.getBoundingClientRect().top - el.getBoundingClientRect().top - 56 : 0;
    // `target` changes on every request, so choosing the same place again scrolls back to it
  }, [target, note, start, style]);

  const folder = folderOf(target.path);
  return (
    <div className="preview">
      <header className="preview-head">
        <h3>{meta?.title ?? fileName(target.path)}</h3>
        <p className="preview-path">{target.path}</p>
        {meta && (
          <p className="preview-meta">
            {shortDate(meta.date)}, edited {shortDate(meta.modifiedAt)}, {meta.sizeKB} KB
          </p>
        )}
        {!!meta?.tags.length && <p className="preview-tags">{meta.tags.map((t) => <span key={t}>#{t}</span>)}</p>}
        <div className="preview-actions">
          <button type="button" className="primary-sm" onClick={() => draft(`About ${target.path}: `)}>
            Ask about this note
          </button>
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
        {start ? (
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
      </div>
      <Related path={target.path} onOpen={openNote} />
    </div>
  );
}

function Reading({ text, start, end }: { text: string; start?: number; end?: number }) {
  const plugins = useMemo(() => (start && end ? [() => rehypeLines(start, end)] : []), [start, end]);
  return (
    <Markdown className="note-text" plugins={plugins}>
      {blankFrontmatter(text)}
    </Markdown>
  );
}

function Source({ text, start = 0, end = 0 }: { text: string; start?: number; end?: number }) {
  return (
    <ol className="source-lines">
      {text.split("\n").map((line, i) => (
        <li key={i} className={i + 1 >= start && i + 1 <= end ? "hl" : undefined}>
          {line || " "}
        </li>
      ))}
    </ol>
  );
}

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
          <li key={r.path}>
            <button type="button" className="note-row" title={r.path} onClick={() => onOpen({ path: r.path })}>
              <Icon name="note" size={14} />
              <span className="lib-title">{r.title}</span>
              <span className="lib-meta">{WHY[r.why]}</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

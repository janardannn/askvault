"use client";

import { memo, useMemo } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { resolveNote, type NoteIndex } from "@/app/lib/note-index";
import { rehypeMarks, rehypeNotes, rehypeTags } from "./markdown-plugins";
import { NoteLink, useNoteIndex } from "./NoteLinks";
import { NoteMark } from "./NoteMark";

type MentionProps = { "data-path": string; "data-line"?: string | number; "data-heading"?: string; "data-as"?: "mark" | "name"; children?: React.ReactNode };

/** "Projects/Harbour%20app.md#L12" to the note and line it points at. */
function noteFromHref(href: string | undefined, idx: NoteIndex | null) {
  if (!href || /^[a-z][a-z+.-]*:/i.test(href)) return null;
  let [name, anchor] = [href, ""];
  try {
    [name, anchor = ""] = decodeURIComponent(href).split("#");
  } catch {
    return null; // not a valid address, so not a note either
  }
  const path = resolveNote(name, idx);
  if (!path) return null;
  const line = /^L(\d+)$/.exec(anchor)?.[1];
  return line ? { path, startLine: Number(line) } : { path, heading: anchor || undefined };
}

function componentsFor(idx: NoteIndex | null, numbers?: ReadonlyMap<string, number>): Components {
  return {
    a: ({ href, children }) => {
      const note = noteFromHref(href, idx);
      if (note && numbers && typeof children === "string" && /\.md\b/i.test(children)) return <NoteMark note={note} />; // its words are the path again
      return note ? (
        <NoteLink note={note}>{children}</NoteLink>
      ) : (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      );
    },
    // never load remote images: a note could hide one that leaks text
    img: ({ src, alt }) => (
      <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noopener noreferrer">
        Image{alt ? `: ${alt}` : ""}
      </a>
    ),
    table: ({ children }) => (
      <div className="md-table-wrap">
        <table>{children}</table>
      </div>
    ),
    "note-mention": ({ "data-path": path, "data-line": line, "data-heading": heading, "data-as": as, children }: MentionProps) => {
      const note = { path, startLine: line ? Number(line) : undefined, heading };
      return as ? <NoteMark note={note} number={as === "mark" ? (numbers?.get(path) ?? null) : undefined} /> : <NoteLink note={note}>{children}</NoteLink>;
    },
  } as Components;
}

/**
 * Markdown with every real note reference made clickable. `plugins` run before that.
 * With `numbers`, paths are shown as small marks. Without, they stay as they were written.
 */
export const Markdown = memo(function Markdown({
  children,
  plugins,
  numbers,
  className = "",
}: {
  children: string;
  plugins?: Options["rehypePlugins"];
  numbers?: ReadonlyMap<string, number>;
  className?: string;
}) {
  const idx = useNoteIndex();
  const components = useMemo(() => componentsFor(idx, numbers), [idx, numbers]);
  const marks = !!numbers;
  // the reader of notes shows them as they are, since it knows the line of every word
  const rehype = useMemo(() => [...(plugins ?? [() => rehypeTags()]), () => rehypeNotes(idx), ...(marks ? [() => rehypeMarks()] : [])], [plugins, idx, marks]);
  return (
    <div className={`md ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={rehype} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
});

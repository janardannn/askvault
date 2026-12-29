"use client";

import { memo, useMemo } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { resolveNote, type NoteIndex } from "@/app/lib/note-index";
import { rehypeNotes, rehypeTags } from "./markdown-plugins";
import { NoteLink, useNoteIndex } from "./NoteLinks";

type MentionProps = { "data-path": string; "data-line"?: string | number; "data-heading"?: string; children?: React.ReactNode };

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

function componentsFor(idx: NoteIndex | null): Components {
  return {
    a: ({ href, children }) => {
      const note = noteFromHref(href, idx);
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
    "note-mention": ({ "data-path": path, "data-line": line, "data-heading": heading, children }: MentionProps) => (
      <NoteLink note={{ path, startLine: line ? Number(line) : undefined, heading }}>{children}</NoteLink>
    ),
  } as Components;
}

/** Markdown with every real note reference made clickable. `plugins` run before that. */
export const Markdown = memo(function Markdown({
  children,
  plugins,
  className = "",
}: {
  children: string;
  plugins?: Options["rehypePlugins"];
  className?: string;
}) {
  const idx = useNoteIndex();
  const components = useMemo(() => componentsFor(idx), [idx]);
  // the reader of notes shows them as they are, since it knows the line of every word
  const rehype = useMemo(() => [...(plugins ?? [() => rehypeTags()]), () => rehypeNotes(idx)], [plugins, idx]);
  return (
    <div className={`md ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={rehype} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
});

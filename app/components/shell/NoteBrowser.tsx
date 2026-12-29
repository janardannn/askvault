"use client";

import { useMemo, useState } from "react";
import { folderTree, type FolderNode } from "@/app/lib/folder-tree";
import { count, shortDate } from "@/app/lib/format";
import { tokenFor } from "@/lib/attach/links";
import type { Filters, NoteMeta } from "@/lib/engine/protocol";
import { useActions } from "@/lib/use-actions";
import { useVault } from "@/lib/use-vault";
import { useInstead } from "@/lib/use-workspace";
import { useNoteIndex } from "../chat/NoteLinks";
import { Empty, Loading } from "../ui/controls";
import { Icon, IconButton } from "../ui/Icon";
import { AddNote } from "./AddNote";
import { useAdd } from "./use-add";

const SHOWN = 40;
const TAGS = 18;

export function NoteBrowser({ filters }: { filters: Filters }) {
  const { notes, facets } = useVault();
  const { openNote, openNotes, toggleTag } = useActions();
  const without = useInstead() === "no notes";
  const tree = useMemo(() => folderTree(facets, notes ?? []), [facets, notes]);
  const recent = useMemo(
    () => [...(notes ?? [])].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, 6),
    [notes],
  );
  const [allTags, setAllTags] = useState(false);

  if (!notes) return <Loading label="Reading your notes" />;
  if (without)
    return (
      <Empty title="No notes open here">
        <button type="button" className="text-btn" onClick={openNotes}>
          Open notes
        </button>
      </Empty>
    );
  if (!notes.length) return <Empty title="No notes here">askvault reads files that end in .md. Check the folder in Settings.</Empty>;
  const tags = allTags ? facets.tags : facets.tags.slice(0, TAGS);

  return (
    <>
      <Group title="Recent" count={null}>
        <ul className="note-list">
          {recent.map((n) => (
            <NoteRow key={n.path} note={n} side={shortDate(n.modifiedAt).replace(/ \d{4}$/, "")} onOpen={openNote} />
          ))}
        </ul>
      </Group>
      <Group title="Folders" count={facets.folders.length} hint="Choose a folder to search only inside it">
        <ul className="tree">
          <Children node={tree} filters={filters} />
        </ul>
      </Group>
      <Group title="Tags" count={facets.tags.length} hint="Choose tags to search only notes that have them">
        {facets.tags.length ? (
          <div className="tag-cloud">
            {tags.map((t) => (
              <button key={t.tag} type="button" className="pill" aria-pressed={!!filters.tags?.includes(t.tag)} onClick={() => toggleTag(t.tag)}>
                #{t.tag} <span className="count">{count(t.notes)}</span>
              </button>
            ))}
            {facets.tags.length > TAGS && (
              <button type="button" className="text-btn" onClick={() => setAllTags((a) => !a)}>
                {allTags ? "Show fewer" : `Show all ${count(facets.tags.length)}`}
              </button>
            )}
          </div>
        ) : (
          <p className="side-note">None of your notes have tags.</p>
        )}
      </Group>
    </>
  );
}

function Group({ title, count: n, hint, children }: { title: string; count: number | null; hint?: string; children: React.ReactNode }) {
  return (
    <details className="side-group" open>
      <summary>
        <Icon name="right" size={13} />
        {title}
        {n !== null && <span className="count">{count(n)}</span>}
      </summary>
      {hint && <p className="side-note">{hint}</p>}
      {children}
    </details>
  );
}

function Children({ node, filters }: { node: FolderNode; filters: Filters }) {
  const { openNote } = useActions();
  const [shown, setShown] = useState(SHOWN);
  return (
    <>
      {node.folders.map((f) => (
        <Folder key={f.path} node={f} filters={filters} />
      ))}
      {node.notes.slice(0, shown).map((n) => (
        <NoteRow key={n.path} note={n} onOpen={openNote} />
      ))}
      {node.notes.length > shown && (
        <li>
          <button type="button" className="text-btn" onClick={() => setShown((s) => s + SHOWN * 2)}>
            Show more ({count(node.notes.length - shown)} left)
          </button>
        </li>
      )}
    </>
  );
}

function Folder({ node, filters }: { node: FolderNode; filters: Filters }) {
  const { setFilters } = useActions();
  const add = useAdd();
  const [open, setOpen] = useState(false);
  const chosen = filters.folder === node.path;
  return (
    <li>
      <div className={`tree-row ${chosen ? "active" : ""}`}>
        <button type="button" className="tree-toggle" aria-expanded={open} aria-label={`Show what is in ${node.name}`} onClick={() => setOpen((o) => !o)}>
          <Icon name="right" size={13} />
        </button>
        <button
          type="button"
          className="tree-name"
          aria-pressed={chosen}
          title={chosen ? `Stop limiting to ${node.path}` : `Search only in ${node.path}`}
          onClick={() => setFilters({ ...filters, folder: chosen ? undefined : node.path })}
        >
          <Icon name="folder" size={14} />
          <span className="lib-title">{node.name}</span>
          <span className="count">{count(node.count)}</span>
        </button>
        <IconButton
          icon="plus"
          size={14}
          className="row-add"
          label={`Ask about the folder ${node.name}`}
          title="Ask about this folder"
          onClick={() => add({ kind: "folder", folder: node.path }, `The folder ${node.name}`)}
        />
      </div>
      {open && (
        <ul>
          <Children node={node} filters={filters} />
        </ul>
      )}
    </li>
  );
}

export function NoteRow({ note, side, onOpen }: { note: NoteMeta; side?: string; onOpen: (n: { path: string }) => void }) {
  const idx = useNoteIndex();
  return (
    <li className="note-item">
      <button
        type="button"
        className="note-row"
        title={note.path}
        draggable
        // dropped on the message box, it is the text that links the note
        onDragStart={(e) => e.dataTransfer.setData("text/plain", tokenFor({ kind: "note", path: note.path }, idx) ?? note.path)}
        onClick={() => onOpen({ path: note.path })}
      >
        <Icon name="note" size={14} />
        <span className="lib-title">{note.title}</span>
        {side && <span className="lib-meta">{side}</span>}
      </button>
      <AddNote path={note.path} title={note.title} />
    </li>
  );
}

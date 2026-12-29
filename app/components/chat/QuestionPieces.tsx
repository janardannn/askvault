"use client";

import { useState } from "react";
import { count, plural } from "@/app/lib/format";
import { resolveNote } from "@/app/lib/note-index";
import { formatOf } from "@/lib/attach/format";
import type { Attached, AttachedGroup, AttachedNote, AttachedPicture, AttachedRecord } from "@/lib/attach/types";
import { getChat } from "@/lib/chats";
import { useActions } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useWorkspace } from "@/lib/use-workspace";
import { fmtTokens } from "@/lib/usage";
import { linesText } from "../shell/note-lines";
import { Dialog } from "../ui/Dialog";
import { Icon, type IconName } from "../ui/Icon";
import { useNoteIndex } from "./NoteLinks";

const viaOf = (p: Attached) => ("via" in p ? p.via : undefined);

interface Props {
  pieces: Attached[];
  /** How many more can't be read any more. */
  damaged: number;
  /** The answer could use nothing else. */
  only: boolean;
  /** The assistant could search the web. */
  web?: boolean;
  format?: string;
}

/** What was sent along with a question, under it. */
export function QuestionPieces({ pieces, damaged, only, web, format }: Props) {
  const [open, setOpen] = useState(false);
  const own = pieces.filter((p) => !viaOf(p));
  const along = pieces.filter(viaOf);
  const layout = formatOf(format);
  if (!own.length && !along.length && !damaged && !only && !web && !layout) return null;
  return (
    <ul className="pieces" aria-label="Sent with this question">
      {own.map((p, i) => (
        <li key={i}>
          <Piece piece={p} />
        </li>
      ))}
      {along.length > 0 && (
        <li>
          <button type="button" className="text-btn pieces-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "Hide what came along" : `and ${alongText(along)}`}
          </button>
        </li>
      )}
      {open &&
        along.map((p, i) => (
          <li key={`along ${i}`}>
            <Piece piece={p} />
          </li>
        ))}
      {damaged > 0 && <li className="piece piece-quiet">{damaged === 1 ? "1 piece can’t be shown" : `${count(damaged)} pieces can’t be shown`}</li>}
      {only && (
        <li className="piece piece-quiet">
          <Icon name="link" size={13} />
          Only what was linked
        </li>
      )}
      {web && (
        <li className="piece piece-quiet">
          <Icon name="globe" size={13} />
          Web search on
        </li>
      )}
      {layout && <li className="piece piece-quiet">Format: {layout.label.toLowerCase()}</li>}
    </ul>
  );
}

/** "4 linked notes", "1 linked note and 2 pictures" */
function alongText(along: Attached[]): string {
  const of = (...kinds: Attached["kind"][]) => along.filter((p) => kinds.includes(p.kind)).length;
  const [notes, pictures, files] = [of("note"), of("picture"), of("document")];
  return [notes && plural(notes, "linked note"), pictures && plural(pictures, "picture"), files && plural(files, "file")].filter(Boolean).join(" and ");
}

const groupIcon = ({ filters }: AttachedGroup): IconName => (filters.folder ? "folder" : filters.tags?.length ? "tag" : "calendar");

/** One thing that was sent. Opens it when it can be opened here. */
export function Piece({ piece }: { piece: Attached }) {
  switch (piece.kind) {
    case "note":
      return <NotePiece piece={piece} />;
    case "picture":
      return <Picture piece={piece} />;
    case "chat":
    case "report":
      return <RecordPiece piece={piece} />;
    default:
      return (
        <span className="piece" title={piece.cut ?? piece.title}>
          <Inside piece={piece} icon={piece.kind === "group" ? groupIcon(piece) : "clip"} />
        </span>
      );
  }
}

/** A folder, a tag or a period sends no text, so what it covers says more. */
const sizeOf = (p: Attached) => (p.kind === "group" ? plural(p.notes, "note") : `${fmtTokens(p.tokens)} tokens`);

function Inside({ piece, icon, part }: { piece: Attached; icon: IconName; part?: string }) {
  return (
    <>
      <Icon name={icon} size={13} />
      <span className="piece-title">
        {piece.title}
        {part && `, ${part}`}
      </span>
      <span className="piece-size">{sizeOf(piece)}</span>
      {piece.cut && <span className="piece-cut">only part of it</span>}
    </>
  );
}

/** Which part of the note, unless its title says so already. */
export function partOf({ title, heading, block, startLine, endLine = startLine }: AttachedNote): string | undefined {
  const last = heading?.split(" > ").pop();
  if (last) return title.includes(last) ? undefined : last;
  if (block) return title.includes(block) ? undefined : `^${block}`;
  return startLine && !/\blines? \d/.test(title) ? linesText({ startLine, endLine: endLine! }) : undefined;
}

/** Where to open the note. A block goes by its id, with the "^" that marks it. */
export const targetOf = ({ path, heading, block, startLine, endLine }: AttachedNote) => ({ path, startLine, endLine, heading: heading ?? (block && `^${block}`) });

function NotePiece({ piece }: { piece: AttachedNote }) {
  const { openNote } = useActions();
  const idx = useNoteIndex();
  const inside = <Inside piece={piece} icon={piece.startLine && !piece.heading && !piece.block ? "quote" : "note"} part={partOf(piece)} />;
  if (idx && !resolveNote(piece.path, idx))
    return (
      <span className="piece" title="This note was moved or deleted, or its folder is left out">
        {inside}
      </span>
    );
  return (
    <button type="button" className="piece" title={piece.cut ?? piece.path} onClick={() => openNote(targetOf(piece))}>
      {inside}
    </button>
  );
}

function RecordPiece({ piece }: { piece: AttachedRecord }) {
  const { openChat, openReport } = useActions();
  const { analysis } = useWorkspace();
  const [gone, setGone] = useState(false);

  async function open() {
    const found = await (piece.kind === "chat" ? getChat(piece.id) : analysis.get(piece.id)).catch(() => null);
    setGone(!found);
    if (!found) return announce(`This ${piece.kind} was deleted`);
    if (piece.kind === "chat") openChat(piece.id);
    else openReport(piece.id);
  }
  return (
    <button type="button" className="piece" title={piece.cut ?? `Open this ${piece.kind}`} onClick={() => void open()}>
      <Inside piece={piece} icon={piece.kind} />
      {gone && <span className="piece-cut">deleted</span>}
    </button>
  );
}

function Picture({ piece }: { piece: AttachedPicture }) {
  const [open, setOpen] = useState(false);
  const { title, page, url, width, height, cut } = piece;
  const name = page && !/\bpage \d/i.test(title) ? `${title}, page ${page}` : title;
  if (!url)
    return (
      <span className="piece" title="This picture has changed, or can’t be opened here">
        <Inside piece={piece} icon="picture" />
      </span>
    );
  return (
    <>
      <button type="button" className="piece-picture" aria-label={`Open ${name}`} title={name} onClick={() => setOpen(true)}>
        <img src={url} alt="" />
      </button>
      {cut && <span className="piece-cut picture-cut" title={cut}>only part of it</span>}
      {open && (
        <Dialog label={name} className="picture-dialog" onClose={() => setOpen(false)}>
          <img src={url} alt={name} />
          <p>
            {name}, {count(width)} by {count(height)} pixels{cut && `. ${cut}`}
          </p>
        </Dialog>
      )}
    </>
  );
}

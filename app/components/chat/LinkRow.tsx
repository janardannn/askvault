"use client";

import { linkIcon, linkName } from "@/app/lib/link-menu";
import { plural } from "@/app/lib/format";
import type { Read } from "@/lib/attach/resolve";
import type { Attached, Linked } from "@/lib/attach/types";
import { useActions } from "@/lib/use-actions";
import { fmtTokens } from "@/lib/usage";
import { Icon } from "../ui/Icon";

/** What the question links to, each with its own way out. */
export function LinkRow({
  links,
  read,
  onMore,
  onRemove,
}: {
  links: Linked[];
  read: Map<string, Read>;
  onMore: (link: Linked) => void;
  onRemove: (link: Linked) => void;
}) {
  if (!links.length) return null;
  return (
    <div className="chips link-row" role="group" aria-label="Linked to this question">
      <span className="chips-label">Linked</span>
      {links.map((l) => (
        <LinkChip key={l.key} link={l} read={read.get(l.key)} onMore={() => onMore(l)} onRemove={() => onRemove(l)} />
      ))}
    </div>
  );
}

function LinkChip({ link: { link }, read, onMore, onRemove }: { link: Linked; read?: Read; onMore: () => void; onRemove: () => void }) {
  const { openNote } = useActions();
  const name = linkName(link);
  const cut = read?.attached.find((a) => a.cut && !cameAlong(a))?.cut;
  // about the notes it links to
  const left = [read?.behind, ...(read?.attached.filter(cameAlong).map((a) => a.cut && `“${a.title}”: ${a.cut}`) ?? [])].filter(Boolean).join(" ");
  const why = read?.problem ?? [cut, left].filter(Boolean).join(" ");
  const inside = (
    <>
      <Icon name={linkIcon(link)} size={13} />
      <span className="chip-text">{name}</span>
    </>
  );
  return (
    <span className={`link-chip ${read?.problem ? "bad" : why ? "cut" : ""}`}>
      {link.kind === "note" || link.kind === "lines" ? (
        <button type="button" className="chip-open" title={`Open ${link.path}`} onClick={() => openNote(targetOf(link))}>
          {inside}
        </button>
      ) : (
        <span className="chip-open" title={name}>
          {inside}
        </span>
      )}
      {read && !read.problem && <Size read={read} />}
      {why && (
        <span className="chip-why" title={why}>
          <Icon name="warning" size={12} />
          {read?.problem ? "can’t be read" : cut ? "only part of it" : "not all its links"}
          <span className="visually-hidden">. {why}</span>
        </span>
      )}
      {link.kind === "note" && (
        <button
          type="button"
          className="chip-more"
          aria-pressed={!!link.more}
          aria-label={`With the notes ${name} links to`}
          title={link.more ? "The notes it links to go along. Press to leave them out." : "Also send the notes it links to"}
          onClick={onMore}
        >
          + its links
        </button>
      )}
      <button type="button" className="chip-remove" aria-label={`Remove ${name}`} title={`Remove ${name}`} onClick={onRemove}>
        <Icon name="close" size={12} />
      </button>
    </span>
  );
}

type NoteLink = Extract<Linked["link"], { path: string; kind: "note" | "lines" }>;

function targetOf(link: NoteLink) {
  if (link.kind === "lines") return { path: link.path, startLine: link.startLine, endLine: link.endLine };
  return { path: link.path, heading: link.heading ?? (link.block && `^${link.block}`) };
}

const cameAlong = (piece: Attached) => "via" in piece && !!piece.via;

/** A folder, a tag or a period sends no text, so what it covers says more. */
function Size({ read: { attached } }: { read: Read }) {
  const [first] = attached;
  if (!first) return null;
  if (first.kind === "group") return <span className="chip-size">{plural(first.notes, "note")}</span>;
  return (
    <span className="chip-size" title="Tokens, the pieces of text a model reads">
      {fmtTokens(attached.reduce((n, a) => n + a.tokens, 0))}
      <span className="visually-hidden"> tokens</span>
    </span>
  );
}

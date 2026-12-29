"use client";

import { count, fileName, folderOf, plural } from "@/app/lib/format";
import type { Source } from "@/app/lib/sources";
import { useActions } from "@/lib/use-actions";
import { partOf, Piece, targetOf } from "../chat/QuestionPieces";
import { Found } from "../chat/ToolSteps";
import { Empty, Loading } from "../ui/controls";
import { Icon } from "../ui/Icon";

export function SourcesPanel({ sources, busy }: { sources: Source[]; busy: boolean }) {
  if (!sources.length)
    return busy ? (
      <Loading label="Looking through your notes" />
    ) : (
      <Empty title="No sources to show">
        When an answer uses your notes, they are listed here with the exact lines. Choose a note in the sidebar to read it here.
      </Empty>
    );
  const rest = sources.filter((s) => !s.linked);
  const groups = [
    { title: "Linked by you", list: sources.filter((s) => s.linked) },
    { title: "Named in the answer", list: rest.filter((s) => s.cited) },
    { title: "Read, but not named", list: rest.filter((s) => !s.cited && s.read) },
    { title: "Also found", list: rest.filter((s) => !s.cited && !s.read) },
  ].filter((g) => g.list.length);
  return (
    <div className="sources">
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 className="side-head">
            {g.title} <span className="count">{count(g.list.length)}</span>
          </h3>
          {g.list.map((s) => (
            <SourceCard key={s.path} source={s} />
          ))}
        </section>
      ))}
    </div>
  );
}

const SHOWN = 3;

function SourceCard({ source }: { source: Source }) {
  const { openNote } = useActions();
  const { path, sections, read, number, linked = [] } = source;
  const first = sections[0];
  const [piece] = linked;
  if (piece && piece.kind !== "note")
    return (
      <div className="source-piece">
        <Piece piece={piece} />
        {piece.cut && <p className="source-cut">{piece.cut}</p>}
      </div>
    );
  const cut = [...new Set(linked.flatMap((p) => p.cut ?? []))];
  // a section that was linked by its heading comes without lines, so it isn't among `sections`
  const headings = new Set(linked.flatMap((p) => (p.kind === "note" && !p.startLine && partOf(p)) || []));
  const via = linked.every((p) => "via" in p && p.via) && piece?.via;
  return (
    <article className="source-card">
      <button
        type="button"
        className="source-title"
        title={path}
        onClick={() => openNote(piece ? targetOf(piece) : { path, startLine: first?.startLine, endLine: first?.endLine, heading: first?.heading })}
      >
        {number ? <span className="note-mark">{number}</span> : <Icon name="note" size={15} />}
        <span className="lib-text">
          <span className="lib-title">{[fileName(path), ...headings].join(", ")}</span>
          {folderOf(path) && <span className="lib-meta">{folderOf(path)}</span>}
        </span>
        {read ? <span className="via">Opened and read</span> : via && <span className="via">Linked in {fileName(via)}</span>}
      </button>
      {cut.map((why) => (
        <p key={why} className="source-cut">
          {why}
        </p>
      ))}
      {sections.slice(0, SHOWN).map((x, i) => (
        <Found key={`${i} ${x.startLine}`} path={path} section={x} short />
      ))}
      {sections.length > SHOWN && (
        <details className="source-more">
          <summary>{plural(sections.length - SHOWN, "more section")}</summary>
          {sections.slice(SHOWN).map((x, i) => (
            <Found key={`${i} ${x.startLine}`} path={path} section={x} short />
          ))}
        </details>
      )}
    </article>
  );
}

"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fileName, folderOf } from "@/app/lib/format";
import { useActions, type NoteTarget } from "@/lib/use-actions";
import { LocateContext } from "./NoteLinks";

const WIDEST = 340;

/**
 * A note that an answer refers to, as its number or by its name. The whole path
 * shows under the mouse, and a click opens it. Without a number it is the name.
 */
export function NoteMark({ note, number }: { note: NoteTarget; number?: number | null }) {
  const { openNote } = useActions();
  const locate = useContext(LocateContext);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const mark = useRef<HTMLAnchorElement>(null);
  const target = note.startLine || note.heading ? note : { ...locate(note.path), ...note };
  const name = fileName(note.path);
  const where = target.startLine ? `line ${target.startLine}` : (target.heading ?? "");

  function show() {
    // a name can be broken over two lines, and the first of them is where the mouse mostly is
    const box = mark.current!.getClientRects()[0] ?? mark.current!.getBoundingClientRect();
    const half = WIDEST / 2 + 12; // it is centered on this
    const left = Math.max(Math.min(half, window.innerWidth / 2), Math.min(box.left + box.width / 2, window.innerWidth - half));
    setPlace(box.top > 120 ? { left, bottom: window.innerHeight - box.top + 7 } : { left, top: box.bottom + 7 });
  }
  const hide = () => setPlace(null);
  useEffect(() => {
    if (!place) return;
    window.addEventListener("scroll", hide, true); // it would stay behind
    return () => window.removeEventListener("scroll", hide, true);
  }, [place]);
  const open = () => {
    hide();
    openNote(target);
  };

  return (
    <>
      <a
        ref={mark}
        role="button"
        tabIndex={0}
        className={number === undefined ? "note-link" : "note-mark"}
        aria-label={`${name}, ${note.path}${where && `, ${where}`}`}
        onClick={open}
        onKeyDown={(e) => {
          if (e.key === "Escape") return hide();
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          open();
        }}
        onPointerEnter={(e) => e.pointerType !== "touch" && show()}
        onPointerLeave={hide}
        onFocus={() => mark.current?.matches(":focus-visible") && show()}
        onBlur={hide}
      >
        {number === undefined ? name : (number ?? "•")}
      </a>
      {place &&
        createPortal(
          <span className="note-tip" style={{ ...place, maxWidth: WIDEST }} aria-hidden>
            <strong>{name}</strong>
            {folderOf(note.path) && <span>{folderOf(note.path)}</span>}
            {where && <span>{where[0].toUpperCase() + where.slice(1)}</span>}
          </span>,
          document.body,
        )}
    </>
  );
}

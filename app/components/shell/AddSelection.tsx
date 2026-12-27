"use client";

import { useEffect, useState, type RefObject } from "react";
import { Icon } from "../ui/Icon";
import { pickedIn, type Picked } from "./note-lines";

interface PickedHere extends Picked {
  /** Where the button goes, inside the scrolled note. */
  top: number;
  left: number;
}

const ROOM = { width: 140, height: 44 }; // what the button needs
const within = (n: number, least: number, most: number) => Math.max(least, Math.min(n, most));

/** The selected part of the note inside `body`, shortly after the selection stops changing. `view` changes when the note is drawn differently. */
export function usePicked(body: RefObject<HTMLElement | null>, note: string, view: string): PickedHere | null {
  const [picked, setPicked] = useState<PickedHere | null>(null);
  useEffect(() => {
    const read = () => {
      const el = body.current;
      const selection = window.getSelection();
      const range = el && selection?.rangeCount ? selection.getRangeAt(0) : null;
      const found = range && pickedIn(el!, note, range);
      if (!found) return setPicked(null);
      const [box, at] = [el!.getBoundingClientRect(), range.getBoundingClientRect()];
      setPicked({
        ...found,
        top: el!.scrollTop + within(at.bottom - box.top + 6, 4, el!.clientHeight - ROOM.height),
        left: within(at.left - box.left, 8, el!.clientWidth - ROOM.width),
      });
    };
    let timer: ReturnType<typeof setTimeout>;
    // the pause also keeps the button long enough to be pressed on a touch screen, where a tap ends the selection
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(read, 200);
    };
    read();
    document.addEventListener("selectionchange", onChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", onChange);
    };
  }, [body, note, view]);
  return picked;
}

/** Sits next to the selected text. */
export function AddSelection({ picked, onAdd }: { picked: PickedHere; onAdd: () => void }) {
  return (
    <button
      type="button"
      className="primary-sm add-selection"
      style={{ top: picked.top, left: picked.left }}
      onMouseDown={(e) => e.preventDefault()} // or the press itself would end the selection
      onClick={onAdd}
    >
      <Icon name="quote" size={14} />
      Ask about this
    </button>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { filesIn } from "./attach/dropped";

/**
 * Takes files dropped anywhere on the window, so that missing the message box
 * doesn't make Chrome leave the page. True while files are being dragged over it.
 */
export function useFileDrop(onFiles: (files: File[]) => void, enabled: boolean): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(onFiles);
  latest.current = onFiles;

  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    const on = <K extends keyof WindowEventMap>(name: K, handle: (e: WindowEventMap[K]) => void) =>
      window.addEventListener(name, handle, { signal: stop.signal });

    // Chrome says that a picture dragged from this page is a file too
    let fromHere = false;
    const hasFiles = (e: DragEvent) => !fromHere && !!e.dataTransfer?.types.includes("Files");
    on("dragstart", () => void (fromHere = true));
    on("dragend", () => void (fromHere = false));

    const accept = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
      setOver(true);
    };
    on("dragenter", accept);
    on("dragover", accept);
    // moving onto something else in the page also counts as leaving, but then there is somewhere it goes to
    on("dragleave", (e) => {
      if (!e.relatedTarget) setOver(false);
    });
    // the pointer only moves again once a drag is over, however it ended
    on("pointermove", () => setOver(false));
    on("drop", (e) => {
      const files = hasFiles(e);
      fromHere = false;
      setOver(false);
      if (!files) return;
      e.preventDefault();
      const dropped = filesIn(e.dataTransfer);
      if (dropped.length) latest.current(dropped);
    });
    return () => {
      stop.abort();
      setOver(false);
    };
  }, [enabled]);

  return over;
}

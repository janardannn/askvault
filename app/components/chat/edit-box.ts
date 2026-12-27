/** Changes the text of the message box the way typing does, so that Cmd+Z takes it back. */
export function replaceText(box: HTMLTextAreaElement, start: number, end: number, text: string): void {
  box.focus();
  box.setSelectionRange(start, end);
  // it is called outdated, but nothing else keeps the undo history
  const typed = start === end && !text ? true : text ? document.execCommand?.("insertText", false, text) : document.execCommand?.("delete");
  if (typed) return;
  box.setRangeText(text, start, end, "end");
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Selects without losing sight of it. */
export function select(box: HTMLTextAreaElement, { start, end }: { start: number; end: number }): void {
  box.focus();
  box.setSelectionRange(start, end);
}

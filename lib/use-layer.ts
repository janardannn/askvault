"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Menus, dialogs and drawers share one stack, so Escape closes only the top
 * one, Tab stays inside a dialog, and focus goes back where it came from.
 */
interface Layer {
  el: HTMLElement;
  close: () => void;
  trap: boolean;
}

const stack: Layer[] = [];
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const focusable = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => !x.closest("[hidden], [inert]"));

function onKey(e: KeyboardEvent) {
  const top = stack[stack.length - 1];
  if (!top || e.defaultPrevented || e.isComposing) return;
  if (e.key === "Escape") {
    e.preventDefault();
    top.close();
    return;
  }
  if (e.key !== "Tab") return;
  const trap = stack.filter((l) => l.trap).at(-1);
  if (!trap) return;
  const items = focusable(trap.el);
  if (!items.length) return e.preventDefault();
  const active = document.activeElement as HTMLElement | null;
  const edge = e.shiftKey ? items[0] : items[items.length - 1];
  if (active === edge || !trap.el.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? items[items.length - 1] : items[0]).focus();
  }
}

export function useLayer(
  ref: RefObject<HTMLElement | null>,
  opts: {
    open?: boolean;
    onClose: () => void;
    trap?: boolean;
    /** Close on a press outside this element, which holds the layer and its button. */
    outside?: RefObject<HTMLElement | null>;
  },
) {
  const { open = true, trap = false, outside } = opts;
  const closeRef = useRef(opts.onClose);
  closeRef.current = opts.onClose;

  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const before = document.activeElement as HTMLElement | null;
    const layer: Layer = { el, close: () => closeRef.current(), trap };
    if (stack.length === 0) document.addEventListener("keydown", onKey);
    stack.push(layer);

    if (!el.contains(before)) (el.querySelector<HTMLElement>("[data-autofocus]") ?? focusable(el)[0] ?? el).focus();

    const onOutside = (e: PointerEvent) => {
      if (!outside?.current?.contains(e.target as Node)) closeRef.current();
    };
    if (outside) document.addEventListener("pointerdown", onOutside);

    return () => {
      stack.splice(stack.indexOf(layer), 1);
      if (stack.length === 0) document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onOutside);
      // only if focus was left behind; a click elsewhere has already moved it
      const now = document.activeElement;
      if (before?.isConnected && (!now || now === document.body || el.contains(now))) before.focus();
    };
  }, [open, trap, outside, ref]);
}

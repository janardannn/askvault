"use client";

/**
 * Where a chat is scrolled to. What is being read stays where it is, also when a
 * report of thousands of pixels takes the place of a small card above it. And
 * what is being waited for comes into view: the end of an answer, a plan with
 * its buttons, or the start of a report.
 */

import { useEffect, useLayoutEffect, useRef } from "react";
import type { UIMessage } from "ai";
import type { Report } from "@/lib/analysis/types";
import { thoroughIn } from "@/lib/thorough";

const ROOM = 16; // pixels above what was brought to the top
/** More while something floats there, which the styles say. */
const roomIn = (stream: HTMLElement) => ROOM + (parseFloat(getComputedStyle(stream).scrollPaddingTop) || 0);
const NEAR = 80; // this close to the end counts as being there

/** A thorough answer. Without a length it is a small card: a plan, its reading, or what is left of a deleted report. */
interface Thorough {
  id: string; // of the message
  state?: Report["state"];
  length: number;
}

/** What is being read, and how far from the top it is. */
interface Place {
  y: number;
  id?: string; // of the message. There is none on the start page
  top: number;
  answer?: Thorough; // as it was then
}

export interface PlaceOptions {
  messages: UIMessage[];
  reports: Report[] | null;
  /** Something else that adds to the end of the chat. */
  events: unknown;
  busy: boolean;
  /** The chat is in front, and no report has its place. */
  isShown: boolean;
}

export function usePlace({ messages, reports, events, busy, isShown }: PlaceOptions) {
  const stream = useRef<HTMLDivElement>(null);
  const follow = useRef(true); // until the person scrolls up to read
  const at = useRef({ y: 0, height: 0 }); // to tell in which direction
  const remember = (el: HTMLElement) => void (at.current = { y: el.scrollTop, height: el.scrollHeight });
  const scrollTo = (el: HTMLElement, y: number) => {
    if (Math.round(y) !== Math.round(el.scrollTop)) el.scrollTop = y;
    remember(el); // so this isn't taken for the person's doing
  };

  const thorough: Thorough[] = messages.flatMap((m) => {
    const id = thoroughIn(m)?.report;
    const report = id === undefined ? undefined : reports?.find((r) => r.id === id);
    return thoroughIn(m) ? [{ id: m.id, state: report?.state, length: report?.markdown.length ?? 0 }] : [];
  });
  const sizes = JSON.stringify(thorough);
  const answer = (id?: string) => thorough.find((t) => t.id === id);

  // ---- what is being read
  const shown = useRef({ sizes, thorough, isShown });
  const place = useRef<Place | null>(null);
  // here the window still is as the person sees it, and right after this it no longer is
  if (stream.current && shown.current.isShown && (shown.current.sizes !== sizes || !isShown)) {
    const was = placeIn(stream.current, shown.current.thorough);
    const now = answer(was.id);
    // inside a report that changes itself only Chrome can keep the place, by the words in view
    const isItself = !!was.answer?.length && !!now?.length && (was.answer.length !== now.length || was.answer.state !== now.state);
    place.current = isShown && isItself ? null : was;
  }
  useLayoutEffect(() => {
    shown.current = { sizes, thorough, isShown };
    const [el, was] = [stream.current, place.current];
    if (!el || !was || !isShown) return;
    place.current = null;
    const turn = turnsIn(el).find((e) => idOf(e) === was.id);
    // a report starts where its card was, also when only the end of that was in view. And so does what is left of a deleted one
    const top = !was.answer?.length === !answer(was.id)?.length ? was.top : Math.max(was.top, roomIn(el));
    scrollTo(el, turn ? el.scrollTop + topFrom(el, turn) - top : was.y);
  });

  // ---- what is being waited for
  const last = messages.at(-1);
  const awaited = answer(last?.id);
  const isPlan = awaited?.length === 0; // or its reading
  const known = useRef(""); // the plan, reading or report that came last. It is brought into view once, and then it's the person who scrolls
  function keepUp() {
    const el = stream.current;
    if (!el || !last || !isShown) return;
    const what = awaited ? `${last.id} ${isPlan ? (awaited.state ? "reading" : "plan") : "report"}` : "";
    const isNew = known.current !== what;
    known.current = what;
    if (!follow.current) return;
    const end = el.scrollHeight - el.clientHeight;
    if (!awaited) return scrollTo(el, end);
    if (isPlan) {
      // all of a small window can be less than one card
      const y = Math.min(end, startOf(el, last.id));
      return scrollTo(el, isNew ? y : Math.max(el.scrollTop, y));
    }
    if (!isNew) return;
    const [question, report] = [startOf(el, messages.at(-2)?.id ?? last.id), startOf(el, last.id)];
    scrollTo(el, Math.min(end, report - question > el.clientHeight / 2 ? report : question));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(keepUp, [messages, events, busy, isShown, sizes]);

  // a notice takes room away, and a plan takes the place of one line without anything here hearing of it
  const latest = useRef({ keepUp, isPlan });
  latest.current = { keepUp, isPlan };
  useEffect(() => {
    const el = stream.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let end = ""; // the last message, and how high it is
    const watch = new ResizeObserver((all) => {
      const { keepUp, isPlan } = latest.current;
      const [before, turn] = [end, turnsIn(el).at(-1)];
      end = turn ? `${idOf(turn)} ${turn.getBoundingClientRect().height}` : "";
      if (all.some((e) => e.target === el) || (isPlan && end !== before)) keepUp();
      // something was opened, such as the steps of an answer, so that is what is read from now on
      else if (el.clientHeight && toEndOf(el) >= NEAR) follow.current = false;
    });
    watch.observe(el);
    watch.observe(el.firstElementChild!);
    return () => watch.disconnect();
  }, []);

  return {
    stream,
    onScroll(e: React.UIEvent<HTMLDivElement>) {
      const el = e.currentTarget;
      if (!el.clientHeight) return;
      const { y, height } = at.current;
      remember(el);
      if (el.scrollTop === y) return; // it was scrolled from here
      // when the chat got shorter, as with a side panel that closes, it was Chrome that scrolled up
      const isUp = el.scrollTop < y && el.scrollHeight >= height;
      const left = toEndOf(el);
      follow.current = isUp ? left < 2 : left < NEAR || follow.current;
    },
    /** From now on what comes is brought into view. */
    toEnd: () => void (follow.current = true),
    /** Brings an answer into view, below its question. */
    goTo(answer: string, question = answer) {
      follow.current = false;
      const el = stream.current;
      if (!el) return;
      scrollTo(el, startOf(el, question));
      // the button that led here can be gone, and without the focus no key scrolls
      if (document.activeElement === document.body) turnsIn(el).find((e) => idOf(e) === answer)?.querySelector("article")?.focus({ preventScroll: true });
    },
  };
}

const turnsIn = (stream: HTMLElement) => [...stream.querySelectorAll<HTMLElement>("[data-message]")];
const idOf = (turn: HTMLElement) => turn.dataset.message!;
/** How much there is below what is in view. */
const toEndOf = (stream: HTMLElement) => stream.scrollHeight - stream.scrollTop - stream.clientHeight;
/** How far below the top of what is in view. */
const topFrom = (stream: HTMLElement, el: HTMLElement) => el.getBoundingClientRect().top - stream.getBoundingClientRect().top;

/** Where to scroll to for a message to be at the top. */
function startOf(stream: HTMLElement, message: string): number {
  const turn = turnsIn(stream).find((e) => idOf(e) === message);
  return turn ? stream.scrollTop + topFrom(stream, turn) - roomIn(stream) : stream.scrollHeight;
}

/**
 * The first message in view. But when there is more than a glimpse of something
 * under a thorough answer, that is what is read, and not the one that can grow.
 */
function placeIn(stream: HTMLElement, thorough: Thorough[]): Place {
  const top = stream.getBoundingClientRect().top;
  const inView = turnsIn(stream).filter((el) => topFrom(stream, el) < stream.clientHeight && el.getBoundingClientRect().bottom > top);
  const under = inView.filter((el, i) => i > 0 && thorough.some((t) => t.id === idOf(inView[i - 1])) && topFrom(stream, el) < stream.clientHeight / 2).at(-1);
  const el = under ?? inView[0];
  const id = el && idOf(el);
  return { y: stream.scrollTop, id, top: el ? topFrom(stream, el) : 0, answer: thorough.find((t) => t.id === id) };
}

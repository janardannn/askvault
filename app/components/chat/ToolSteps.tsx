"use client";

import { useState } from "react";
import { headline, isLookingUp, isRunning, searchLimit, summarize, toolText } from "@/app/lib/tool-text";
import { sourcesOf, type Source, type SourceSection } from "@/app/lib/sources";
import { waitingFor } from "@/app/lib/status-text";
import { pagesOf } from "@/app/lib/web-pages";
import { NOT_KEPT } from "@/lib/keep-shapes";
import { useActions } from "@/lib/use-actions";
import { useVault } from "@/lib/use-vault";
import { Icon } from "../ui/Icon";
import { NoteLink } from "./NoteLinks";
import { ViaMark } from "./ViaMark";
import { PageLink } from "./WebPages";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** What the assistant did, one line per step. Folds into a summary once it has finished. */
export function ToolSteps({ parts, live }: { parts: any[]; live: boolean }) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const running = live || parts.some(isRunning);
  const open = choice ?? running;
  const failed = parts.some(hasFailed);
  const limit = parts.map(searchLimit).find((n) => n !== null);
  const { openSettings } = useActions();
  return (
    <div className={`steps ${open ? "open" : ""}`}>
      <button type="button" className="steps-head" aria-expanded={open} onClick={() => setChoice(!open)}>
        <Icon name="right" size={14} />
        <span>{running ? headline(parts.at(-1)) : summarize(parts)}</span>
        {failed && !running && <span className="steps-failed">one step failed</span>}
      </button>
      {open && (
        <ol className="steps-list">
          {parts.map((p, i) => (
            <Step key={p.toolCallId ?? i} part={p} />
          ))}
        </ol>
      )}
      {open && limit && (
        <p className="steps-note">
          One answer can search the web {limit} times, and this one had used them all. Your next question gets new ones.{" "}
          <button type="button" className="text-btn" onClick={() => openSettings("advanced")}>
            Change the limit
          </button>
        </p>
      )}
    </div>
  );
}

const hasFailed = (part: any) => part.state === "output-error" && !searchLimit(part);

const SHOWN = 6;

function Step({ part }: { part: any }) {
  const [open, setOpen] = useState(false);
  const running = isRunning(part);
  const { icon, doing, did, result } = toolText(part);
  const detail = detailOf(part);
  const { status } = useVault();
  const waiting = isLookingUp(part) && waitingFor(status);
  const line = (
    <>
      <Icon name={icon} size={14} />
      <span className="step-text">{running ? doing : did}</span>
      {result && <span className="step-result">{result}</span>}
    </>
  );
  return (
    <li className={`step ${running ? "running" : ""}`}>
      {detail.length ? (
        <button type="button" className="step-line" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {line}
          <Icon name="down" size={12} />
        </button>
      ) : (
        <div className="step-line">
          {line}
          {part.type === "tool-read_note" && part.output?.path && (
            <NoteLink note={{ path: part.output.path, heading: part.input?.heading }}>Open</NoteLink>
          )}
        </div>
      )}
      {waiting && <p className="step-wait">{waiting}</p>}
      {hasFailed(part) && <p className="step-error">Couldn’t finish: {part.errorText === NOT_KEPT ? "The reason wasn’t saved." : part.errorText}</p>}
      {open && (
        <ul className="step-detail">
          {detail.slice(0, SHOWN).map((d) => (
            <li key={d.key}>{d.node}</li>
          ))}
          {detail.length > SHOWN && <li className="step-more">and {detail.length - SHOWN} more</li>}
        </ul>
      )}
    </li>
  );
}

function detailOf(part: any): { key: string; node: React.ReactNode }[] {
  if (part.state !== "output-available" || part.type === "tool-read_note") return [];
  if (part.type === "tool-search_web")
    return pagesOf(part).map((p) => ({
      key: p.url,
      node: (
        <span className="step-page">
          <PageLink page={p}>{p.title}</PageLink> <span className="muted">{p.site}</span>
          {p.text && <span className="found-text">{preview(p.text)}</span>}
        </span>
      ),
    }));
  if (part.type === "tool-look_in_memory" || part.type === "tool-remember")
    return [part.output?.entries ?? part.output?.changed].flat().flatMap((e: any, i) => (e ? [{ key: String(i), node: <span>{typeof e === "string" ? e : (e.title ?? "")}</span> }] : []));
  if (part.type === "tool-related_notes")
    return (Array.isArray(part.output) ? part.output : []).map((r: any) => ({
      key: r.path,
      node: (
        <span className="step-note">
          <NoteLink note={{ path: r.path }} /> <span className="muted">{r.why}</span>
        </span>
      ),
    }));
  if (part.type === "tool-list_notes") {
    const notes: any[] = Array.isArray(part.output) ? part.output : (part.output?.notes ?? []);
    // the first version saved plain paths
    return notes.map((n) => n.path ?? n).map((path) => ({ key: path, node: <NoteLink note={{ path }} /> }));
  }
  return sourcesOf([part], null).flatMap((s: Source) =>
    s.sections.length
      ? s.sections.map((x) => ({ key: `${s.path}:${x.startLine}`, node: <Found path={s.path} section={x} /> }))
      : [{ key: s.path, node: <NoteLink note={{ path: s.path }} /> }],
  );
}

/** One found section: opens the note at those lines. */
export function Found({ path, section, short = false }: { path: string; section: SourceSection; short?: boolean }) {
  const { openNote } = useActions();
  const { heading, startLine, endLine, text, via, claim } = section;
  const where = [claim?.trim().replace(/[.:;,]$/, "") || heading || (short && startLine <= 1 ? "Top of the note" : ""), `line${endLine > startLine ? `s ${startLine} to ${endLine}` : ` ${startLine}`}`];
  return (
    <button type="button" className="found" onClick={() => openNote({ path, startLine, endLine, heading })}>
      <span className="found-head">
        {!short && <span className="found-path">{path}</span>}
        <span className="found-where">{where.filter(Boolean).join(", ")}</span>
        {via.map((v) => (
          <ViaMark key={v} via={v} />
        ))}
      </span>
      <span className="found-text">{preview(text)}</span>
    </button>
  );
}

/** The first lines worth reading: no heading marks, rules or properties. */
function preview(text: string): string {
  if (text === NOT_KEPT) return "This part of the note has changed, or can’t be read here.";
  return text
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .split("\n")
    .filter((l) => l.trim() && !/^(#+ |---|```|\|[-| ]+\|$)/.test(l))
    .slice(0, 3)
    .join(" ")
    .replace(/[*_`=]{2,}|\[\[|\]\]/g, "")
    .slice(0, 220);
}

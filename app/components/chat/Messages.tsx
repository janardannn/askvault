"use client";

import { memo, useMemo, useState } from "react";
import type { UIMessage } from "ai";
import { reusedPart } from "@/app/lib/cost";
import { filterChips } from "@/app/lib/filters";
import { clock, fullTime, money, plural } from "@/app/lib/format";
import { quotesNotFound } from "@/app/lib/quote-check";
import { sourcesOf } from "@/app/lib/sources";
import { isTool } from "@/app/lib/tool-text";
import { labelFor } from "@/lib/catalog";
import { filtersOf, lastQuestion, type MetaEvt } from "@/lib/chats";
import type { MessageMeta } from "@/lib/engine/protocol";
import { providerIconSrc } from "@/lib/models";
import { useActions } from "@/lib/use-actions";
import { Gem } from "../Gem";
import { CopyButton } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { Markdown } from "./Markdown";
import { LocateContext, useNoteIndex } from "./NoteLinks";
import { QuoteCheck } from "./QuoteCheck";
import { ToolSteps } from "./ToolSteps";

export interface MessagesProps {
  messages: UIMessage[];
  events: MetaEvt[];
  busy: boolean;
  /** The answer whose sources are in the side panel. */
  selected: string | null;
  onSources: (messageId: string) => void;
  onRetry: () => void;
}

const metaOf = (m: UIMessage) => (m.metadata ?? {}) as Partial<MessageMeta>;
const textOf = (m: UIMessage) =>
  m.parts.map((p) => (p.type === "text" ? p.text : "")).filter(Boolean).join("\n\n").trim();
/** "Projects, #harbour", or nothing when every note was searched. */
const scopeOf = (question?: UIMessage) => filterChips(filtersOf(question)).map((c) => c.label).join(", ");
const NO_QUOTES: string[] = [];
const hasContent = (m: UIMessage) => textOf(m).length > 0 || m.parts.some(isTool);

/** The conversation, with markers and errors where they happened. */
export function Messages({ messages, events, busy, selected, onSources, onRetry }: MessagesProps) {
  const last = messages.at(-1);
  const lastEvent = events.at(-1);
  const after = (id: string | null) =>
    events
      .filter((e) => e.afterId === id)
      .map((e) =>
        e.kind === "error" ? (
          <ErrorRow key={e.id} event={e} onRetry={!busy && e === lastEvent && id === (last?.id ?? null) ? onRetry : undefined} />
        ) : (
          <Marker key={e.id} event={e} />
        ),
      );
  const question = lastQuestion(messages);
  const askedBy = (i: number) => lastQuestion(messages.slice(0, i));
  const isLive = (m: UIMessage) => busy && m === last;
  const waiting = busy && !(last?.role === "assistant" && hasContent(last));

  return (
    <>
      {after(null)}
      {messages.map((m, i) => (
        <div key={m.id} className="turn">
          {m.role === "user" ? (
            <Question message={m} />
          ) : hasContent(m) ? (
            <Answer
              message={m}
              live={isLive(m)}
              notFound={isLive(m) ? NO_QUOTES : quotesNotFound(messages, i)}
              selected={m.id === selected}
              onSources={onSources}
              scope={scopeOf(askedBy(i))}
              question={!busy && m === last && question ? question : null}
            />
          ) : null}
          {after(m.id)}
        </div>
      ))}
      {waiting && (
        <div className="row row-assistant">
          <Avatar />
          <div className="msg-body">
            <Scope text={scopeOf(question)} live />
            <span className="thinking" role="status" aria-label="Thinking">
              <span /> <span /> <span />
            </span>
          </div>
        </div>
      )}
    </>
  );
}

function Avatar() {
  return (
    <div className="avatar">
      <Gem size={18} />
    </div>
  );
}

/** Which notes an answer could look at, so a missing one doesn't look like a missing note. */
function Scope({ text, live }: { text: string; live?: boolean }) {
  if (!text) return null;
  return (
    <p className="msg-scope">
      <Icon name="filter" size={13} />
      {live ? "Only searching" : "Only searched"} {text}
    </p>
  );
}

function Marker({ event }: { event: MetaEvt }) {
  return (
    <div className="marker" role="note">
      {event.kind === "model"
        ? `From here on, answers come from ${event.label}`
        : "Earlier messages no longer fit, so the model doesn’t see them"}
    </div>
  );
}

function Time({ iso }: { iso?: string }) {
  const text = clock(iso);
  return text ? (
    <time className="msg-time" dateTime={iso} title={fullTime(iso)}>
      {text}
    </time>
  ) : null;
}

const Question = memo(function Question({ message }: { message: UIMessage }) {
  return (
    <div className="row row-user">
      <div className="bubble-user">{textOf(message)}</div>
      <Time iso={metaOf(message).createdAt} />
    </div>
  );
});

type Block = { kind: "text"; text: string } | { kind: "tools"; parts: unknown[] };

/** Tool calls that follow one another become one group. */
function blocksOf(message: UIMessage): Block[] {
  const out: Block[] = [];
  for (const p of message.parts) {
    const last = out.at(-1);
    if (p.type === "text" && p.text.trim()) out.push({ kind: "text", text: p.text });
    else if (isTool(p)) {
      if (last?.kind === "tools") last.parts.push(p);
      else out.push({ kind: "tools", parts: [p] });
    }
  }
  return out;
}

const Answer = memo(function Answer({
  message,
  live,
  notFound,
  selected,
  scope,
  question,
  onSources,
}: {
  message: UIMessage;
  live: boolean;
  notFound: string[]; // quotes that aren't in what was read
  selected: boolean;
  scope: string;
  question: UIMessage | null; // set on the last answer only
  onSources: (id: string) => void;
}) {
  const idx = useNoteIndex();
  const { draft } = useActions();
  const { model, createdAt, usage } = metaOf(message);
  const reused = reusedPart(usage);
  const text = textOf(message);
  const blocks = blocksOf(message);
  const sources = useMemo(() => sourcesOf(message.parts, idx), [message, idx]);
  const locate = useMemo(() => {
    const first = new Map(sources.map((s) => [s.path, s.sections[0]]));
    return (path: string) => {
      const s = first.get(path);
      return s && { startLine: s.startLine, endLine: s.endLine, heading: s.heading };
    };
  }, [sources]);

  return (
    <div className="row row-assistant">
      <Avatar />
      <article className={`msg-body ${selected ? "selected" : ""}`} aria-label="Answer">
        <Scope text={scope} live={live} />
        <LocateContext.Provider value={locate}>
          {blocks.map((b, i) =>
            b.kind === "text" ? (
              <Markdown key={i}>{b.text}</Markdown>
            ) : (
              <ToolSteps key={i} parts={b.parts} live={live && i === blocks.length - 1} />
            ),
          )}
        </LocateContext.Provider>
        <QuoteCheck quotes={notFound} />
        {!live && (
          <footer className="msg-foot">
            {sources.length > 0 && (
              <button type="button" className="foot-btn sources-btn" aria-pressed={selected} onClick={() => onSources(message.id)}>
                <Icon name="stack" size={14} />
                {plural(sources.length, "source")}
              </button>
            )}
            {text && <CopyButton text={text} className="foot-btn" />}
            {question && (
              <button
                type="button"
                className="foot-btn"
                title="Read every relevant note about this, and write a report"
                onClick={() => draft(textOf(question), { mode: "thorough", filters: filtersOf(question) })}
              >
                Go through all notes
              </button>
            )}
            <span className="foot-meta">
              {model && <ModelName id={model} />}
              {typeof usage?.cost === "number" && <span title={`${usage.input} tokens in, ${usage.output} out`}>{usage.cost === 0 ? "free" : money(usage.cost)}</span>}
              {reused && <span title={reused.title}>{reused.text}</span>}
              <Time iso={createdAt} />
            </span>
          </footer>
        )}
      </article>
    </div>
  );
});

function ModelName({ id }: { id: string }) {
  const icon = providerIconSrc(id);
  return (
    <span className="msg-model" title={id}>
      {icon && <span className="msg-model-logo" style={{ maskImage: `url(${icon})` }} />}
      {labelFor(id)}
    </span>
  );
}

function ErrorRow({ event, onRetry }: { event: MetaEvt; onRetry?: () => void }) {
  const { openSettings } = useActions();
  const [open, setOpen] = useState(false);
  return (
    <div className="row row-assistant">
      <Avatar />
      <div className="msg-body msg-body-error" role="alert">
        <p className="error-line">
          <Icon name="warning" size={16} />
          {event.reason}
        </p>
        <div className="error-actions">
          {event.settings && (
            <button type="button" className="primary-sm" onClick={() => openSettings(event.settings!)}>
              {event.settings === "key" ? "Open key settings" : "Open model settings"}
            </button>
          )}
          {onRetry && (
            <button type="button" className={event.settings ? "ghost-sm" : "primary-sm"} onClick={onRetry}>
              Retry
            </button>
          )}
          {event.detail && (
            <button type="button" className="ghost-sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? "Hide details" : "Show details"}
            </button>
          )}
          {open && <CopyButton text={event.detail ?? ""} label="Copy details" />}
        </div>
        {open && <pre className="error-raw">{event.detail}</pre>}
      </div>
    </div>
  );
}

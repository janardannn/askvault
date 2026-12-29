"use client";

import { memo, useMemo, useRef, useState } from "react";
import type { UIMessage } from "ai";
import { reusedPart } from "@/app/lib/cost";
import { filterChips } from "@/app/lib/filters";
import { clock, count, finely, fullTime, plural } from "@/app/lib/format";
import { quotesNotFound } from "@/app/lib/quote-check";
import { numbersOf, soundPieces, sourcesOf, type Source } from "@/app/lib/sources";
import { isTool } from "@/app/lib/tool-text";
import { webPagesIn } from "@/app/lib/web-pages";
import { attachedIn, isOnlyLinked, mayUseWeb } from "@/lib/attach/send";
import type { QuestionMeta } from "@/lib/attach/types";
import { labelFor } from "@/lib/catalog";
import { askedBackIn, isForChat, suggestionIn, type Suggestion as Suggested } from "@/lib/chat-tools";
import { filtersOf, lastQuestion, limitsOf, type MetaEvt } from "@/lib/chats";
import { asChoice, EFFORT_NAMES } from "@/lib/effort";
import type { MessageMeta } from "@/lib/engine/protocol";
import { providerIconSrc } from "@/lib/models";
import { TRIES } from "@/lib/steady";
import { usePrices } from "@/lib/settings";
import { isThorough, thoroughIn } from "@/lib/thorough";
import { isMarkdown } from "@/lib/vault-browser";
import { useInstead } from "@/lib/use-workspace";
import { useActions } from "@/lib/use-actions";
import { useGraph, useMemory } from "@/lib/use-memory";
import { Gem } from "../Gem";
import { ThoroughAnswer, type ThoroughTools } from "../thorough/ThoroughAnswer";
import { CopyButton } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { AskBack } from "./AskBack";
import { Markdown } from "./Markdown";
import { LocateContext, useNoteIndex } from "./NoteLinks";
import { CostButton, QuestionCost } from "./QuestionCost";
import { QuestionActions } from "./QuestionActions";
import { QuestionPieces } from "./QuestionPieces";
import { QuestionText } from "./QuestionText";
import { QuoteCheck } from "./QuoteCheck";
import { Suggestion } from "./Suggestion";
import { ToolSteps } from "./ToolSteps";
import { Recalled } from "../memory/Recalled";
import { WebPages } from "./WebPages";

export interface MessagesProps {
  messages: UIMessage[];
  /** The same, with each report as the text of its answer. Null until the reports are known. */
  read: UIMessage[] | null;
  events: MetaEvt[];
  busy: boolean;
  /** Set while askvault asks the model again by itself, because it failed. */
  tryNumber?: number | null;
  /** The answer whose sources are in the side panel. */
  selected: string | null;
  onSources: (messageId: string) => void;
  onRetry: () => void;
  /** Asks the last question again, in Thorough. */
  onThorough: (question: UIMessage) => void;
  /** The assistant offered to read everything relevant, and the person wants to see that. */
  onSuggested: (suggested: Suggested, question: UIMessage) => void;
  /** An answer to what the assistant asked back. */
  onReply: (text: string) => void;
  tools: ThoroughTools;
}

const metaOf = (m: UIMessage) => (m.metadata ?? {}) as Partial<MessageMeta>;
export const textOf = (m: UIMessage) =>
  m.parts.map((p) => (p.type === "text" ? p.text : "")).filter(Boolean).join("\n\n").trim();
/** "Projects, #harbour", or nothing when every note was searched. */
const scopeOf = (question?: UIMessage) => filterChips(filtersOf(question)).map((c) => c.label).join(", ");
const NO_QUOTES: string[] = [];
const hasContent = (m: UIMessage) => textOf(m).length > 0 || m.parts.some(isTool) || !!metaOf(m).cut || !!thoroughIn(m);

/** The conversation, with markers and errors where they happened. */
export function Messages({ messages, read, events, busy, tryNumber, selected, onSources, onRetry, onThorough, onSuggested, onReply, tools }: MessagesProps) {
  const { memory } = useMemory();
  const graph = useGraph();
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

  const again = busy && tryNumber && (
    <p className="msg-again" role="status">
      <Icon name="retry" size={13} />
      The model failed, so askvault is asking it again ({tryNumber} of {TRIES})
    </p>
  );

  return (
    <>
      {after(null)}
      {messages.map((m, i) => (
        <div key={m.id} className="turn" data-message={m.id}>
          {m.role === "user" ? (
            <Question
              message={m}
              answer={thoroughIn(messages[i + 1]) ? messages[i + 1] : undefined}
              usage={messages[i + 1] && metaOf(messages[i + 1]).usage}
              answered={messages[i + 1]?.role === "assistant" || (busy && m === last)}
              busy={busy}
            />
          ) : thoroughIn(m) ? (
            <div className="row row-assistant">
              <Avatar />
              <ThoroughAnswer
                message={m}
                question={askedBy(i)}
                text={textOf(askedBy(i) ?? m)}
                last={m === last}
                busy={busy}
                selected={m.id === selected}
                tools={tools}
                onSources={onSources}
              />
            </div>
          ) : hasContent(m) ? (
            <Answer
              message={m}
              live={isLive(m)}
              notFound={isLive(m) || !read ? NO_QUOTES : quotesNotFound(read, i, memory && graph)}
              selected={m.id === selected}
              onSources={onSources}
              asked={askedBy(i)}
              question={!busy && m === last && question ? question : null}
              onThorough={onThorough}
              onSuggested={onSuggested}
              onReply={onReply}
              reply={messages[i + 1]?.role === "user" ? textOf(messages[i + 1]) : undefined}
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
            {again}
          </div>
        </div>
      )}
      {!waiting && again}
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

const Question = memo(function Question({
  message,
  answer,
  usage,
  answered,
  busy,
}: {
  message: UIMessage;
  answer?: UIMessage; // set when it is a thorough one
  usage: MessageMeta["usage"]; // of its answer
  answered: boolean; // or about to be
  busy: boolean;
}) {
  const text = textOf(message);
  const { pieces, damaged } = useMemo(() => {
    const all = attachedIn(message);
    const pieces = soundPieces(all);
    return { pieces, damaged: all.length - pieces.length };
  }, [message]);
  const { createdAt, format, estimate, lost } = (message.metadata ?? {}) as Partial<QuestionMeta>;
  const web = mayUseWeb(message);
  return (
    <div className="row row-user">
      {text && (
        <div className="bubble-user">
          <QuestionText text={text} pieces={pieces} />
        </div>
      )}
      <QuestionPieces pieces={pieces} damaged={damaged} only={isOnlyLinked(message)} web={web} format={format} />
      <div className="question-foot">
        <QuestionActions message={message} filters={limitsOf(message, answer)} text={text} pieces={pieces} busy={busy} />
        <span className="question-when">
          {isThorough(message) ? <span className="question-mode">Thorough</span> : <QuestionCost usage={usage} estimate={estimate} lost={lost} answered={answered} />}
          <Time iso={createdAt} />
        </span>
      </div>
    </div>
  );
});

/** The map from before for as long as nothing in it changes, so that a new word doesn't draw the whole answer again. */
function useSame(map: Map<string, number>): Map<string, number> {
  const last = useRef(map);
  if (last.current.size !== map.size || [...map].some(([path, n]) => last.current.get(path) !== n)) last.current = map;
  return last.current;
}

type Block = { kind: "text"; text: string } | { kind: "tools"; parts: unknown[] };

/** Tool calls that follow one another become one group. */
function blocksOf(message: UIMessage): Block[] {
  const out: Block[] = [];
  for (const p of message.parts) {
    const last = out.at(-1);
    if (p.type === "text" && p.text.trim()) out.push({ kind: "text", text: p.text });
    else if (isTool(p) && !isForChat(p)) {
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
  asked,
  question,
  onSources,
  onThorough,
  onSuggested,
  onReply,
  reply,
}: {
  message: UIMessage;
  live: boolean;
  notFound: string[]; // quotes that aren't in what was read
  selected: boolean;
  asked?: UIMessage; // the question this answers
  question: UIMessage | null; // set on the last answer only
  onSources: (id: string) => void;
  onThorough: (question: UIMessage) => void;
  onSuggested: MessagesProps["onSuggested"];
  onReply: (text: string) => void;
  reply?: string; // what the person said next
}) {
  const idx = useNoteIndex();
  const without = useInstead() === "no notes";
  const { model, createdAt, usage, effort, cut, recalled } = metaOf(message);
  const level = asChoice(effort);
  const prices = usePrices();
  const reused = reusedPart(usage, prices);
  const text = textOf(message);
  const blocks = blocksOf(message);
  const suggested = question && suggestionIn(message.parts);
  const askedBack = live ? null : askedBackIn(message.parts);
  const sources = useMemo(() => sourcesOf(message.parts, idx, attachedIn(asked)), [message, idx, asked]);
  const numbers = useSame(numbersOf(sources));
  const pages = useMemo(() => (live ? [] : webPagesIn(message.parts)), [message, live]);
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
        <Scope text={scopeOf(asked)} live={live} />
        <LocateContext.Provider value={locate}>
          {blocks.map((b, i) =>
            b.kind === "text" ? (
              <Markdown key={i} numbers={numbers}>
                {b.text}
              </Markdown>
            ) : (
              <ToolSteps key={i} parts={b.parts} live={live && i === blocks.length - 1} />
            ),
          )}
        </LocateContext.Provider>
        {!live && cut && <CutShort own={cut === "limit"} empty={!text} />}
        <QuoteCheck quotes={notFound} />
        <WebPages pages={pages} />
        {askedBack && <AskBack {...askedBack} picked={reply} onPick={question ? onReply : undefined} />}
        {suggested && <Suggestion suggested={suggested} onChoose={(s) => onSuggested(s, question)} />}
        {!live && (
          <footer className="msg-foot">
            {sources.length > 0 && (
              <button type="button" className="foot-btn sources-btn" title="Everything this answer could draw on" aria-pressed={selected} onClick={() => onSources(message.id)}>
                <Icon name="stack" size={14} />
                {behind(sources)}
              </button>
            )}
            {!!recalled?.length && <Recalled ids={recalled} />}
            {text && <CopyButton text={text} className="foot-btn" />}
            {question && !without && !suggested && !askedBack && (
              <button
                type="button"
                className="foot-btn"
                title={`Read every relevant note about this in full, and write a report. You see the notes${prices ? " and the cost" : ""} first.`}
                onClick={() => onThorough(question)}
              >
                Go through all notes
              </button>
            )}
            <span className="foot-meta">
              {model && <ModelName id={model} />}
              {level && <span title="How long the model was asked to think">{level === "none" ? "no thinking" : `${EFFORT_NAMES[level].toLowerCase()} effort`}</span>}
              {prices && typeof usage?.cost === "number" && <Price usage={usage} lost={(asked?.metadata as Partial<QuestionMeta> | undefined)?.lost} />}
              {reused && <span title={reused.title}>{reused.text}</span>}
              <Time iso={createdAt} />
            </span>
          </footer>
        )}
      </article>
    </div>
  );
});

/** "12 passages in 5 notes". Says how much is behind an answer before anyone opens it. */
function behind(sources: Source[]): string {
  const passages = sources.reduce((sum, s) => sum + s.sections.length, 0);
  // what was linked can be a picture or a chat
  const notes = plural(sources.length, sources.every((s) => isMarkdown(s.path)) ? "note" : "source");
  return passages > sources.length ? `${plural(passages, "passage")} in ${notes}` : notes;
}

/** All that an answer cost, with sending the question. */
function Price({ usage, lost }: { usage: NonNullable<MessageMeta["usage"]>; lost?: QuestionMeta["lost"] }) {
  const all = usage.cost! + (lost?.cost ?? 0);
  const text = all === 0 ? "free" : finely(all);
  const title = `${count(usage.input)} tokens in, ${count(usage.output)} out${usage.web ? `, and ${plural(usage.web, "web search", "web searches")}` : ""}`;
  if (!usage.sent) return <span title={title}>{text}</span>;
  return (
    <CostButton usage={usage} lost={lost} title={`${title}. Shows what each part cost`}>
      {all === 0 ? text : `${text} in all`}
    </CostButton>
  );
}

/** Why an answer isn't finished, and what helps. */
export const cutShort = (own: boolean, empty: boolean) =>
  `${empty ? "There was no room left for an answer." : "This answer isn’t finished."} ${
    own
      ? `It reached the limit you set, which counts thinking as well. ${empty ? "Raise the limit or choose a lower effort, then ask again." : "Ask it to go on, or raise the limit."}`
      : `The model can’t write more at once. ${empty ? "Choose a lower effort or another model, then ask again." : "Ask it to go on."}`
  }`;

/** An answer that looks finished but isn't would mislead. */
function CutShort({ own, empty }: { own: boolean; empty: boolean }) {
  const { openSettings } = useActions();
  return (
    <div className="cut-short" role="note">
      <Icon name="warning" size={14} />
      <p>
        {cutShort(own, empty)}{" "}
        {own && (
          <button type="button" className="text-btn" onClick={() => openSettings("advanced")}>
            Change the limit
          </button>
        )}
      </p>
    </div>
  );
}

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

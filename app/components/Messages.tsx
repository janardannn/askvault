"use client";

import { useState } from "react";
import { labelFor } from "@/lib/catalog";
import type { MetaEvt } from "@/lib/chats";
import { providerIconSrc } from "@/lib/models";
import type { NoteContent, SearchHit } from "@/lib/vault-browser";
import { Gem } from "./Gem";
import { Markdown } from "./Markdown";
import { NoteLink } from "./NoteLinks";

const TOOL_META: Record<string, { icon: string; verb: string }> = {
  "tool-search_vault": { icon: "✦", verb: "Searching" },
  "tool-list_notes": { icon: "❖", verb: "Listing notes" },
  "tool-read_note": { icon: "◆", verb: "Reading" },
};

export function Avatar() {
  return (
    <div className="avatar">
      <Gem size={18} />
    </div>
  );
}

/** Short visible clock for a message, e.g. "12:40 AM". */
function fmtClock(iso?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Render messages with UI-only markers/errors interleaved at their anchor points. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function interleave(messages: any[], events: MetaEvt[], onRetry?: () => void) {
  const out: React.ReactNode[] = [];
  const lastId = messages[messages.length - 1]?.id ?? null;
  const lastEvent = events[events.length - 1];
  const render = (e: MetaEvt) =>
    e.kind === "error" ? (
      <ErrorRow
        key={e.id}
        reason={e.reason ?? ""}
        detail={e.detail}
        onRetry={e === lastEvent && e.afterId === lastId ? onRetry : undefined}
      />
    ) : (
      <MetaEvent key={e.id} evt={e} />
    );
  const emit = (evts: MetaEvt[]) => evts.forEach((e) => out.push(render(e)));

  emit(events.filter((e) => e.afterId === null));
  for (const message of messages) {
    out.push(
      message.role === "user" ? (
        <UserRow key={message.id} message={message} />
      ) : (
        <AssistantRow key={message.id} message={message} />
      ),
    );
    emit(events.filter((e) => e.afterId === message.id));
  }
  return out;
}

function MetaEvent({ evt }: { evt: MetaEvt }) {
  const text =
    evt.kind === "model"
      ? `switched to ${evt.label}`
      : "compacted earlier context to fit the model";
  return (
    <div className="meta-event">
      <span className="meta-line" />
      <span className="meta-text">✦ {text}</span>
      <span className="meta-line" />
    </div>
  );
}

function ErrorRow({
  reason,
  detail,
  onRetry,
}: {
  reason: string;
  detail?: string;
  onRetry?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(detail ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* ignore */
    }
  }
  return (
    <div className="row row-assistant">
      <Avatar />
      <div className="msg-body msg-body-error">
        <div className="msg-meta">
          <span className="msg-who">askvault</span>
        </div>
        <div className="error-line">{reason}</div>
        {onRetry && (
          <button className="ghost-sm error-retry" onClick={onRetry}>
            Retry
          </button>
        )}
        {detail && (
          <div className="error-detail">
            <button className="error-toggle" onClick={() => setOpen((o) => !o)}>
              <svg
                className={`error-chev ${open ? "open" : ""}`}
                width="13"
                height="13"
                viewBox="0 0 24 24"
                aria-hidden
              >
                <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {open ? "hide details" : "show details"}
            </button>
            {open && (
              <div className="error-raw">
                <button className="error-copy" onClick={copy} title="Copy raw error">
                  {copied ? "copied" : "copy"}
                </button>
                <pre>{detail}</pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Full date + time for the hover tooltip, e.g. "Jun 3, 2026, 12:40 AM". */
function fmtTime(iso?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function UserRow({ message }: { message: any }) {
  const text = message.parts
    .map((p: any) => (p.type === "text" ? p.text : ""))
    .join("");
  const iso = message.metadata?.createdAt;
  return (
    <div className="row row-user">
      <div className="u-wrap">
        <div className="bubble-user">{text}</div>
        {fmtClock(iso) && (
          <time className="msg-time" data-full={fmtTime(iso)}>
            {fmtClock(iso)}
          </time>
        )}
      </div>
    </div>
  );
}

function AssistantRow({ message }: { message: any }) {
  const [copied, setCopied] = useState(false);
  const text = message.parts
    .filter((p: any) => p.type === "text")
    .map((p: any) => p.text)
    .join("\n\n")
    .trim();
  const hasContent =
    text.length > 0 ||
    message.parts.some(
      (p: any) => typeof p.type === "string" && p.type.startsWith("tool-"),
    );

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* ignore */
    }
  }

  // an errored turn can leave an empty assistant stub (just the model badge) — skip it
  if (!hasContent) return null;

  return (
    <div className="row row-assistant">
      <Avatar />
      <div className="msg-body">
        <div className="msg-meta">
          <span className="msg-who">askvault</span>
          {message.metadata?.model &&
            (() => {
              const icon = providerIconSrc(message.metadata.model);
              return (
                <span className="msg-model" title={message.metadata.model}>
                  {icon ? (
                    <span
                      className="msg-model-logo"
                      style={{
                        WebkitMaskImage: `url(${icon})`,
                        maskImage: `url(${icon})`,
                      }}
                    />
                  ) : (
                    <span className="msg-model-dot" />
                  )}
                  {labelFor(message.metadata.model)}
                </span>
              );
            })()}
          {fmtClock(message.metadata?.createdAt) && (
            <time className="msg-time" data-full={fmtTime(message.metadata.createdAt)}>
              {fmtClock(message.metadata.createdAt)}
            </time>
          )}
          {text && (
            <button className="copy-btn" onClick={copy} title="Copy">
              {copied ? "copied" : "copy"}
            </button>
          )}
        </div>
        {message.parts.map((part: any, i: number) => {
          if (part.type === "text" && part.text) {
            return <Markdown key={i}>{part.text}</Markdown>;
          }
          if (typeof part.type === "string" && part.type.startsWith("tool-")) {
            return <ToolPart key={i} part={part} />;
          }
          return null;
        })}
      </div>
    </div>
  );
}

function ToolPart({ part }: { part: any }) {
  const meta = TOOL_META[part.type] ?? { icon: "◆", verb: part.type };
  const running =
    part.state === "input-streaming" || part.state === "input-available";
  const query = part.input?.query as string | undefined;
  const notePath = part.input?.path as string | undefined;

  return (
    <div className="tool">
      <div className={`tool-head ${running ? "running" : ""}`}>
        <span className="tool-icon">{meta.icon}</span>
        <span>
          {meta.verb}
          {query ? (
            ` “${query}”`
          ) : notePath ? (
            <>
              {" "}
              <NoteLink path={notePath} />
            </>
          ) : (
            ""
          )}
          {running ? "…" : ""}
        </span>
      </div>

      {part.state === "output-available" &&
        part.type === "tool-search_vault" && (
          <SearchResults hits={part.output as SearchHit[]} />
        )}
      {part.state === "output-available" && part.type === "tool-list_notes" && (
        <div className="tool-note">
          {(part.output as string[]).length} notes in the vault
        </div>
      )}
      {part.state === "output-available" && part.type === "tool-read_note" && (
        <div className="tool-note">
          read <NoteLink path={(part.output as NoteContent).path} />
          {(part.output as NoteContent).truncated ? " · truncated" : ""}
        </div>
      )}
      {part.state === "output-error" && (
        <div className="tool-note err">couldn’t complete: {part.errorText}</div>
      )}
    </div>
  );
}

function SearchResults({ hits }: { hits: SearchHit[] }) {
  if (!hits?.length) return <div className="tool-note">no matches found</div>;
  return (
    <div className="hits stagger">
      {hits.map((hit, i) => (
        <div
          key={hit.path}
          className="hit"
          style={{ "--i": i } as React.CSSProperties}
        >
          <div className="hit-path">
            <span className="file-ico">◆</span>
            <NoteLink path={hit.path} />
          </div>
          {hit.matches[0] && (
            <pre className="hit-snippet">{hit.matches[0].text}</pre>
          )}
        </div>
      ))}
    </div>
  );
}

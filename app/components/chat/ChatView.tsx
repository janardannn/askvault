"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UIMessage } from "ai";
import { chatCost, NO_COST, type ChatCost } from "@/app/lib/cost";
import { quotesNotFound, quoteWarning } from "@/app/lib/quote-check";
import { sourcesOf, type Source } from "@/app/lib/sources";
import type { Report } from "@/lib/analysis/types";
import { attachedIn } from "@/lib/attach/send";
import type { Outgoing } from "@/lib/attach/types";
import { lastQuestion, type MetaEvt, type StoredChat } from "@/lib/chats";
import { getContextLength } from "@/lib/context";
import type { EffortChoice } from "@/lib/effort";
import type { Filters, MessageMeta } from "@/lib/engine/protocol";
import { getSettings, useSettings } from "@/lib/settings";
import { useActions, type Mode } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useChatSession } from "@/lib/use-chat-session";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { contextUsage, type CtxUsage } from "@/lib/usage";
import { ModelNotice } from "../ModelNotice";
import { Composer, type Draft, type Sending } from "./Composer";
import { cutShort, Messages, textOf } from "./Messages";
import { useNoteIndex } from "./NoteLinks";
import { StartPage } from "./StartPage";
import type { Unsent } from "./use-question";

/** What the rest of the window shows about the chat in front. */
export interface ChatInfo {
  started: boolean;
  lastId: string | null; // of the newest message
  busy: boolean;
  /** Of a question that isn't sent yet, because what it links to is read first. */
  sending: Sending;
  cost: ChatCost;
  usage: CtxUsage;
  sources: Source[];
}

export const emptyInfo = (model: string): ChatInfo => ({
  started: false,
  lastId: null,
  busy: false,
  sending: null,
  cost: NO_COST,
  usage: contextUsage([], model, getSettings().chat.space),
  sources: [],
});

/** What isn't sent yet in one chat, for as long as the tab is open. */
export interface KeptDraft extends Unsent {
  /** Set for a chat without any question, with its own choices. No list has it. */
  fresh?: { pref: string | null; effort: EffortChoice | null };
}

export interface ChatViewProps {
  id: string;
  hidden: boolean;
  initialMessages: UIMessage[];
  initialEvents: MetaEvt[];
  apiKey: string;
  pref: string;
  /** Set when that choice belongs to this chat alone. */
  own: string | null;
  /** The same for how long the model thinks. */
  effort: EffortChoice | null;
  onPref: (model: string) => void;
  extra: string;
  mode: Mode;
  onMode: (m: Mode) => void;
  filters: Filters;
  draft: Draft | null;
  /** By chat. Written while typing, and read when a chat is opened. */
  drafts: Map<string, KeptDraft>;
  /** The path of the note open in the side panel. */
  note: string | null;
  chats: StoredChat[];
  reports: Report[];
  notice: React.ReactNode;
  onSaved: () => void;
  /** null when the chat closes. */
  onInfo: (id: string, info: ChatInfo | null) => void;
  onShowSources: () => void;
}

export function ChatView(props: ChatViewProps) {
  const { id, hidden, onInfo, onShowSources, filters, drafts, own, effort } = props;
  const workspace = useWorkspace();
  const vault = useVault();
  const { setFilters, review } = useActions();
  const idx = useNoteIndex();
  const session = useChatSession({ ...props, workspace, vaultLabel: vault.label });
  const { messages, events, model, busy } = session;

  // the newest answer, until another one is chosen
  const [chosen, setChosen] = useState<string | null>(null);
  const newest = messages.filter((m) => m.role === "assistant").at(-1)?.id ?? null;
  const selected = messages.some((m) => m.id === chosen) ? chosen : newest;
  const at = messages.findIndex((m) => m.id === selected);
  const selectedParts = messages[at]?.parts;
  const asked = lastQuestion(messages.slice(0, Math.max(at, 0)));
  const sources = useMemo(() => sourcesOf(selectedParts ?? [], idx, attachedIn(asked)), [selectedParts, idx, asked]);

  const [sending, setSending] = useState<Sending>(null);
  const info = useInfo(messages, model, busy, sending, sources);
  useEffect(() => onInfo(id, info), [id, info, onInfo]);
  useEffect(() => () => onInfo(id, null), [id, onInfo]);

  const showSources = useCallback(
    (messageId: string) => {
      setChosen(messageId);
      onShowSources();
    },
    [onShowSources],
  );

  const wasBusy = useRef(false);
  useEffect(() => {
    if (busy === wasBusy.current) return;
    wasBusy.current = busy;
    if (busy) announce("Looking through your notes");
    else if (events.at(-1)?.kind === "error") announce("The answer failed");
    else {
      const { length } = quotesNotFound(messages, messages.length - 1);
      const last = messages.at(-1);
      const cut = (last?.metadata as Partial<MessageMeta> | undefined)?.cut;
      const ended = !last || !cut ? "Answer ready" : hidden ? "The answer in another chat isn’t finished." : cutShort(cut === "limit", !textOf(last));
      announce(length ? `${ended.replace(/\.$/, "")}. ${quoteWarning(length)}` : ended);
    }
  }, [busy, events, messages, hidden]);

  const stream = useRef<HTMLDivElement>(null);
  const follow = useRef(true); // keep the end in view, unless the person has scrolled up to read
  useEffect(() => {
    const el = stream.current;
    if (el && follow.current && messages.length) el.scrollTop = el.scrollHeight;
    // a notice or a filter below it also takes away room
  }, [messages, events, busy, hidden, filters, vault.status?.state]);

  function send(question: Outgoing) {
    follow.current = true;
    setChosen(null);
    session.send(question);
  }

  const empty = messages.length === 0;
  const keepUnsent = useCallback(
    (now: Unsent | null) => void (now ? drafts.set(id, { ...now, ...(empty && { fresh: { pref: own, effort } }) }) : drafts.delete(id)),
    [drafts, id, empty, own, effort],
  );
  return (
    <div className="view chat-view" hidden={hidden}>
      <div
        ref={stream}
        className="stream"
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="column">
          {empty ? (
            <StartPage mode={props.mode} chats={props.chats} reports={props.reports} onAsk={(text) => send({ text })} />
          ) : (
            <Messages
              messages={messages}
              events={events}
              busy={busy}
              selected={selected}
              onSources={showSources}
              onRetry={session.retry}
            />
          )}
        </div>
      </div>
      <div className="dock column">
        {props.notice}
        <ModelNotice pref={props.pref} onChange={props.onPref} />
        <Composer
          mode={props.mode}
          onMode={props.onMode}
          filters={filters}
          onFilters={setFilters}
          busy={busy}
          active={!hidden}
          model={model}
          draft={props.draft}
          chatId={id}
          note={props.note}
          unsent={drafts.get(id)}
          onUnsent={keepUnsent}
          onSending={setSending}
          onSend={send}
          onStop={() => void session.stop()}
          onReview={(text, kind, paths) => review(text, kind === "linked" ? { kind: "notes", paths } : { kind, filters })}
        />
      </div>
    </div>
  );
}

/** Changes identity only when something the rest of the window shows has changed. */
function useInfo(messages: UIMessage[], model: string, busy: boolean, sending: Sending, sources: Source[]): ChatInfo {
  const { space } = useSettings().chat;
  // the model's real size is known once the model list has loaded
  const [, sized] = useState(0);
  useEffect(() => {
    let live = true;
    void getContextLength(model).then(() => live && sized((n) => n + 1));
    return () => {
      live = false;
    };
  }, [model]);

  const next: ChatInfo = {
    started: messages.length > 0,
    lastId: messages.at(-1)?.id ?? null,
    busy,
    sending,
    cost: chatCost(messages),
    usage: contextUsage(messages, model, space),
    sources,
  };
  const key = JSON.stringify([
    next.lastId, busy, sending, next.cost, next.usage.pct, next.usage.budget, next.usage.window,
    sources.map((s) => [s.path, s.cited, s.read, s.sections.length, s.linked?.length]),
  ]);
  const kept = useRef({ key: "", info: next });
  if (kept.current.key !== key) kept.current = { key, info: next };
  return kept.current.info;
}

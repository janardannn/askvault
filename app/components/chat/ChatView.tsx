"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UIMessage } from "ai";
import { chatCost, NO_COST, type ChatCost } from "@/app/lib/cost";
import { quotesNotFound, quoteWarning } from "@/app/lib/quote-check";
import { sourcesOf, type Source } from "@/app/lib/sources";
import type { Report } from "@/lib/analysis/types";
import type { MetaEvt, StoredChat } from "@/lib/chats";
import { getContextLength } from "@/lib/context";
import type { Filters } from "@/lib/engine/protocol";
import { getSettings, useSettings } from "@/lib/settings";
import { useActions, type Mode } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useChatSession } from "@/lib/use-chat-session";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { contextUsage, type CtxUsage } from "@/lib/usage";
import { ModelNotice } from "../ModelNotice";
import { Composer, type Draft } from "./Composer";
import { Messages } from "./Messages";
import { useNoteIndex } from "./NoteLinks";
import { StartPage } from "./StartPage";

/** What the rest of the window shows about the chat in front. */
export interface ChatInfo {
  started: boolean;
  lastId: string | null; // of the newest message
  busy: boolean;
  cost: ChatCost;
  usage: CtxUsage;
  sources: Source[];
}

export const emptyInfo = (model: string): ChatInfo => ({
  started: false,
  lastId: null,
  busy: false,
  cost: NO_COST,
  usage: contextUsage([], model, getSettings().chat.space),
  sources: [],
});

export interface ChatViewProps {
  id: string;
  hidden: boolean;
  initialMessages: UIMessage[];
  initialEvents: MetaEvt[];
  apiKey: string;
  pref: string;
  onPref: (model: string) => void;
  extra: string;
  mode: Mode;
  onMode: (m: Mode) => void;
  filters: Filters;
  draft: Draft | null;
  chats: StoredChat[];
  reports: Report[];
  notice: React.ReactNode;
  onSaved: () => void;
  /** null when the chat closes. */
  onInfo: (id: string, info: ChatInfo | null) => void;
  onShowSources: () => void;
}

export function ChatView(props: ChatViewProps) {
  const { id, hidden, onInfo, onShowSources, filters } = props;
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
  const selectedParts = messages.find((m) => m.id === selected)?.parts;

  const info = useInfo(messages, model, busy, useMemo(() => sourcesOf(selectedParts ?? [], idx), [selectedParts, idx]));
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
      announce(length ? `Answer ready. ${quoteWarning(length)}` : "Answer ready");
    }
  }, [busy, events, messages]);

  const stream = useRef<HTMLDivElement>(null);
  const follow = useRef(true); // keep the end in view, unless the person has scrolled up to read
  useEffect(() => {
    const el = stream.current;
    if (el && follow.current && messages.length) el.scrollTop = el.scrollHeight;
    // a notice or a filter below it also takes away room
  }, [messages, events, busy, hidden, filters, vault.status?.state]);

  function send(text: string) {
    follow.current = true;
    setChosen(null);
    session.send(text);
  }

  const empty = messages.length === 0;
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
            <StartPage mode={props.mode} chats={props.chats} reports={props.reports} onAsk={send} />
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
          draft={props.draft}
          onSend={send}
          onStop={() => void session.stop()}
          onReview={(text, kind) => review(text, { kind, filters })}
        />
      </div>
    </div>
  );
}

/** Changes identity only when something the rest of the window shows has changed. */
function useInfo(messages: UIMessage[], model: string, busy: boolean, sources: Source[]): ChatInfo {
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
    cost: chatCost(messages),
    usage: contextUsage(messages, model, space),
    sources,
  };
  const key = JSON.stringify([
    next.lastId, busy, next.cost, next.usage.pct, next.usage.budget, next.usage.window,
    sources.map((s) => [s.path, s.cited, s.read, s.sections.length]),
  ]);
  const kept = useRef({ key: "", info: next });
  if (kept.current.key !== key) kept.current = { key, info: next };
  return kept.current.info;
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DirectChatTransport, type UIMessage } from "ai";
import { createVaultAgent } from "@/lib/agent";
import { AUTO_FREE, labelFor, markRefused, resolveModel } from "@/lib/catalog";
import { explainError, isPrivacyRefusal, rawError } from "@/lib/errors";
import { repairHistory } from "@/lib/history";
import { saveModel } from "@/lib/store";
import { useCatalog } from "@/lib/use-catalog";
import { newChatId, saveTurn, type StoredChat, type MetaEvt } from "@/lib/chats";
import { listNotes } from "@/lib/vault-browser";
import { buildNoteIndex, NoteLinksProvider, type NoteIndex } from "./NoteLinks";
import { ConstellationField } from "./ConstellationField";
import { Avatar, interleave } from "./Messages";
import { ModelNotice } from "./ModelNotice";
import { ModelSwitcher } from "./ModelSwitcher";
import { HistoryPanel } from "./HistoryPanel";
import { AboutPanel } from "./AboutPanel";
import { MigratePanel } from "./MigratePanel";
import { SettingsPanel, type SettingsSection } from "./SettingsPanel";
import { ContextRing } from "./ContextRing";
import { Gem } from "./Gem";
import type { Secrets } from "@/lib/secrets";
import { getSettings } from "@/lib/settings";
import { contextUsage, type CtxUsage } from "@/lib/usage";
import { getContextLength } from "@/lib/context";
import {
  buildExtraInstructions,
  loadAgentConfig,
  saveAgentConfig,
  type AgentConfig,
} from "@/lib/agent-config";

const EXAMPLES = [
  "Where are my notes on this project?",
  "Find notes that mention deadlines",
  "Summarize what I wrote about onboarding",
];

export function Chat(props: {
  secrets: Secrets;
  onSecrets: (s: Secrets) => void;
  model: string;
  handle: FileSystemDirectoryHandle;
  vaultLabel: string;
  onLock: () => void;
  onChangeVault: () => void;
  onRemoveKey: () => void;
  onRemoveAll: () => Promise<void>;
}) {
  // the saved choice: a fixed model id, or "Best free"
  const [pref, setPref] = useState(props.model);
  const { best, notice } = useCatalog();
  // a chat keeps the free model it started with unless that model has a problem
  const [startedWith, setStartedWith] = useState<string | null>(null);
  const forced = notice && notice.reason !== "better";
  const model =
    pref === AUTO_FREE
      ? ((!forced && startedWith) || best.current || AUTO_FREE)
      : resolveModel(pref);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [migrateOpen, setMigrateOpen] = useState(false);
  const [settings, setSettings] = useState<SettingsSection | null>(null);
  const [agentConfig, setAgentConfig] = useState<AgentConfig>(() => ({
    presets: [],
    custom: "",
  }));
  // load persisted agent customization once on the client
  useEffect(() => setAgentConfig(loadAgentConfig()), []);
  const extra = useMemo(() => buildExtraInstructions(agentConfig), [agentConfig]);

  const [usage, setUsage] = useState<CtxUsage>(() => contextUsage([], props.model));
  const onUsage = useCallback((u: CtxUsage) => setUsage(u), []);

  const [active, setActive] = useState<{
    id: string;
    initial: UIMessage[];
    events: MetaEvt[];
  }>(() => ({ id: newChatId(), initial: [], events: [] }));

  function changeModel(next: string) {
    setPref(next);
    setStartedWith(null);
    saveModel(next);
  }
  function updateAgentConfig(next: AgentConfig) {
    setAgentConfig(next);
    saveAgentConfig(next);
  }
  function newChat() {
    setStartedWith(null);
    setActive({ id: newChatId(), initial: [], events: [] });
  }
  function openChat(chat: StoredChat) {
    setStartedWith(null);
    setActive({ id: chat.id, initial: chat.messages, events: chat.events ?? [] });
    setHistoryOpen(false);
  }

  // a new vault means a new conversation
  const prevHandle = useRef(props.handle);
  useEffect(() => {
    if (prevHandle.current !== props.handle) {
      prevHandle.current = props.handle;
      newChat();
    }
  }, [props.handle]);

  return (
    <main className="chat">
      <header className="topbar glass">
        <div className="topbar-left">
          <button className="brand-sm" title="New chat" onClick={newChat}>
            <Gem size={24} />
            <span>askvault</span>
            <svg className="brand-plus" width="14" height="14" viewBox="0 0 24 24" aria-hidden>
              <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
          <button
            className="icon-btn"
            title="Chat history"
            onClick={() => setHistoryOpen(true)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
              <path
                d="M3 5v5h5M3.5 9a9 9 0 1 1-.8 5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path d="M12 8v4l3 2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <ContextRing usage={usage} onClick={() => setSettings("assistant")} />
          <button
            className="icon-btn"
            title="Import / export chats"
            onClick={() => setMigrateOpen(true)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
              <path d="M8 21V7m0 14l-3.5-3.5M8 21l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M16 3v14m0-14l-3.5 3.5M16 3l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            className="icon-btn"
            title="About askvault"
            onClick={() => setAboutOpen(true)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
              <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M12 11v5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <circle cx="12" cy="7.5" r="1.2" fill="currentColor" />
            </svg>
          </button>
        </div>
        <div className="topbar-right">
          <ModelSwitcher value={pref} onChange={changeModel} />
          <button
            className="vault-pill"
            title={`${props.vaultLabel} · read-only — click to change vault`}
            onClick={props.onChangeVault}
          >
            <span className="vault-lock">🔒</span>
            <span className="vault-name">{props.vaultLabel}</span>
            <svg width="11" height="11" viewBox="0 0 24 24" className="chev" aria-hidden>
              <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" />
            </svg>
          </button>
          <button
            className="icon-btn"
            title="Settings"
            aria-label="Settings"
            onClick={() => setSettings("key")}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
              <path
                d="M4 7h10m4 0h2M4 17h2m4 0h10"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="16" cy="7" r="2.3" fill="none" stroke="currentColor" strokeWidth="2" />
              <circle cx="8" cy="17" r="2.3" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          </button>
          <button className="ghost-sm" onClick={props.onLock}>
            Lock
          </button>
        </div>
      </header>

      <ChatSession
        key={active.id}
        chatId={active.id}
        initialMessages={active.initial}
        initialEvents={active.events}
        apiKey={props.secrets.openrouter}
        model={model}
        pref={pref}
        onChangeModel={changeModel}
        onStarted={setStartedWith}
        handle={props.handle}
        vaultLabel={props.vaultLabel}
        extra={extra}
        onUsage={onUsage}
      />

      {historyOpen && (
        <HistoryPanel
          currentId={active.id}
          onClose={() => setHistoryOpen(false)}
          onSelect={openChat}
          onNew={() => {
            newChat();
            setHistoryOpen(false);
          }}
        />
      )}

      {aboutOpen && <AboutPanel onClose={() => setAboutOpen(false)} />}
      {migrateOpen && <MigratePanel onClose={() => setMigrateOpen(false)} />}
      {settings && (
        <SettingsPanel
          section={settings}
          onSection={setSettings}
          onClose={() => setSettings(null)}
          secrets={props.secrets}
          onSecrets={props.onSecrets}
          modelPref={pref}
          onModel={changeModel}
          vaultLabel={props.vaultLabel}
          onChangeVault={props.onChangeVault}
          agentConfig={agentConfig}
          onAgentConfig={updateAgentConfig}
          usage={usage}
          onRemoveKey={props.onRemoveKey}
          onRemoveAll={props.onRemoveAll}
        />
      )}
    </main>
  );
}

function ChatSession({
  chatId,
  initialMessages,
  initialEvents,
  apiKey,
  model,
  pref,
  onChangeModel,
  onStarted,
  handle,
  vaultLabel,
  extra,
  onUsage,
}: {
  chatId: string;
  initialMessages: UIMessage[];
  initialEvents: MetaEvt[];
  apiKey: string;
  model: string;
  pref: string;
  onChangeModel: (model: string) => void;
  onStarted: (model: string) => void;
  handle: FileSystemDirectoryHandle;
  vaultLabel: string;
  extra: string;
  onUsage: (u: CtxUsage) => void;
}) {
  // keep the latest model/vault readable inside stable callbacks
  const modelRef = useRef(model);
  modelRef.current = model;
  const vaultRef = useRef(vaultLabel);
  vaultRef.current = vaultLabel;
  // read the latest agent customization live inside the (stable) agent
  const extraRef = useRef(extra);
  extraRef.current = extra;
  const messagesRef = useRef<UIMessage[]>(initialMessages);

  // UI-only system markers (model switched, context compacted) — never sent to the model
  const [events, setEvents] = useState<MetaEvt[]>(initialEvents);
  const eventsRef = useRef<MetaEvt[]>(initialEvents);
  eventsRef.current = events;
  // the model under which the last message was actually SENT
  const lastUsedModelRef = useRef(lastModelOf(initialMessages) ?? model);

  const onCompact = useCallback(() => {
    setEvents((prev) => {
      if (prev[prev.length - 1]?.kind === "compact") return prev; // don't repeat
      const afterId = messagesRef.current[messagesRef.current.length - 1]?.id ?? null;
      return [...prev, { id: `c${Date.now()}`, kind: "compact", afterId }];
    });
  }, []);

  const causeRef = useRef<unknown>(null);
  const transport = useMemo(
    () =>
      new DirectChatTransport({
        agent: createVaultAgent({
          apiKey,
          getModel: () => modelRef.current,
          root: handle,
          onCompact,
          getExtra: () => extraRef.current,
          allowTraining: () => getSettings().allowTraining,
        }),
        // stamp each assistant message with the model + a timestamp
        messageMetadata: () => ({
          model: modelRef.current,
          createdAt: new Date().toISOString(),
        }),
        // the SDK passes on only a generic message, so keep the real error
        onError: (err) => {
          causeRef.current = err;
          return err instanceof Error ? err.message : String(err);
        },
      }),
    [apiKey, handle, onCompact],
  );

  const persist = useCallback(
    (msgs: UIMessage[], evts: MetaEvt[]) =>
      saveTurn({
        id: chatId,
        messages: msgs,
        model: modelRef.current,
        vaultLabel: vaultRef.current,
        events: evts,
      }),
    [chatId],
  );

  const { messages, sendMessage, regenerate, stop, status, setMessages } = useChat({
    id: chatId,
    // stored messages are generic UIMessage[]; useChat infers a tool-specialized
    // message type from the agent, so cast at this boundary
    messages: repairHistory(initialMessages) as never,
    transport,
    onFinish: ({ messages, isError }) => {
      if (isError) return; // onError has already saved this turn, with its error
      const clean = repairHistory(messages as UIMessage[]);
      if (clean !== messages) setMessages(clean as never);
      void persist(clean, eventsRef.current);
    },
    onError: (reported) => {
      const err = causeRef.current ?? reported;
      causeRef.current = null;
      // the SDK swallows caught errors, so log the raw one for the stack
      console.error("[askvault] send error:", err);
      const clean = repairHistory(messagesRef.current);
      messagesRef.current = clean;
      setMessages(clean as never);

      const failed = modelRef.current;
      const refusal = isPrivacyRefusal(err);
      if (refusal && pref === AUTO_FREE) void markRefused(failed);

      const next: MetaEvt[] = [
        ...eventsRef.current,
        {
          id: `e${Date.now()}`,
          kind: "error",
          reason: explainError(err, failed),
          detail: rawError(err),
          model: failed,
          afterId: clean[clean.length - 1]?.id ?? null,
        },
      ];
      eventsRef.current = next;
      setEvents(next);
      void persist(clean, next);
    },
  });
  messagesRef.current = messages;

  // save the question as soon as it is sent, so closing the tab can't lose it
  useEffect(() => {
    if (status === "submitted") void persist(repairHistory(messagesRef.current), eventsRef.current);
  }, [status, persist]);

  // live context-usage for the navbar ring. recompute on each message/model
  // change; `ctxReady` bumps once the model catalog resolves so the window size
  // (and thus the budget) is accurate rather than the fallback.
  const [ctxReady, setCtxReady] = useState(0);
  useEffect(() => {
    let ok = true;
    getContextLength(model).then(() => ok && setCtxReady((n) => n + 1));
    return () => {
      ok = false;
    };
  }, [model]);
  const usage = useMemo(
    () => contextUsage(messages, model),
    [messages, model, ctxReady],
  );
  useEffect(() => onUsage(usage), [usage, onUsage]);

  // index the real vault so note references become "open in Obsidian" links.
  // re-walk it (cheap) on mount, on window focus (after editing in Obsidian),
  // and on each send — so notes created/renamed mid-session still linkify.
  // since linkify is render-time, refreshing re-links the whole transcript.
  const [noteIndex, setNoteIndex] = useState<NoteIndex | null>(null);
  const refreshIndex = useCallback(() => {
    listNotes(handle)
      .then((notes) => setNoteIndex(buildNoteIndex(vaultRef.current, notes)))
      .catch(() => {});
  }, [handle]);
  useEffect(() => {
    refreshIndex();
    window.addEventListener("focus", refreshIndex);
    return () => window.removeEventListener("focus", refreshIndex);
  }, [refreshIndex]);

  const [input, setInput] = useState("");
  const busy = status === "submitted" || status === "streaming";
  const endRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<HTMLElement>(null);
  const stickRef = useRef(true); // auto-scroll only while parked near the bottom

  const onStreamScroll = useCallback(() => {
    const el = streamRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  // Follow new content only if the user hasn't scrolled up to read.
  useEffect(() => {
    if (stickRef.current) endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  function submit(text: string) {
    if (!text.trim() || busy) return;
    stickRef.current = true; // sending your own message always jumps to the bottom
    refreshIndex(); // pick up notes created/renamed since the chat opened
    // mark a model switch only when this message actually USES a different model
    // than the previous message — never on the first message or a mere dropdown change.
    if (messages.length > 0 && model !== lastUsedModelRef.current) {
      const afterId = messages[messages.length - 1]?.id ?? null;
      setEvents((prev) => [
        ...prev,
        { id: `m${Date.now()}`, kind: "model", label: labelFor(model), afterId },
      ]);
    }
    lastUsedModelRef.current = model;
    onStarted(model);
    sendMessage({ text, metadata: { createdAt: new Date().toISOString() } } as never);
    setInput("");
  }

  function retry() {
    const kept = eventsRef.current.slice(0, -1); // the error being retried
    eventsRef.current = kept;
    setEvents(kept);
    stickRef.current = true;
    lastUsedModelRef.current = model;
    void regenerate();
  }

  const empty = messages.length === 0;

  return (
    <NoteLinksProvider value={noteIndex}>
      <ConstellationField active={busy} density={empty ? 1.25 : 0.55} quiet={!empty} />

      <section
        ref={streamRef}
        onScroll={onStreamScroll}
        className={`stream ${empty ? "is-empty" : ""}`}
      >
        {empty && (
          <div className="hero stagger">
            <div className="hero-gem" style={{ "--i": 0 } as React.CSSProperties}>
              <Gem size={72} />
            </div>
            <h2 style={{ "--i": 1 } as React.CSSProperties} className="shimmer">
              Light up your second brain
            </h2>
            <p className="muted hero-sub" style={{ "--i": 2 } as React.CSSProperties}>
              Ask in plain language — I search, list, and read your notes, and
              nothing else. They go only to the model, never to a server.
            </p>
            <div className="examples" style={{ "--i": 3 } as React.CSSProperties}>
              {EXAMPLES.map((ex) => (
                <button key={ex} className="example" onClick={() => submit(ex)}>
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {interleave(messages, events, busy ? undefined : retry)}

        {busy &&
          (() => {
            // show "thinking" while waiting — incl. when the assistant message
            // exists but has no visible content yet (we hide empty stubs)
            const last = messages[messages.length - 1];
            const lastHasContent =
              last?.role === "assistant" &&
              last.parts.some(
                (p: any) =>
                  (p.type === "text" && p.text?.trim()) ||
                  (typeof p.type === "string" && p.type.startsWith("tool-")),
              );
            if (last && last.role !== "user" && lastHasContent) return null;
            return (
              <div className="row row-assistant">
                <Avatar />
                <div className="msg-body">
                  <div className="thinking">
                    <span /> <span /> <span />
                  </div>
                </div>
              </div>
            );
          })()}

        <div ref={endRef} />
      </section>

      <ModelNotice pref={pref} onChange={onChangeModel} />

      <form
        className="composer glass"
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
      >
        <span className="composer-spark">✦</span>
        <input
          value={input}
          placeholder="Search your vault…"
          onChange={(e) => setInput(e.currentTarget.value)}
          autoFocus
        />
        {busy ? (
          <button type="button" className="send" onClick={() => void stop()} title="Stop" aria-label="Stop">
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
              <rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" />
            </svg>
          </button>
        ) : (
          <button type="submit" className="send" disabled={!input.trim()} title="Send" aria-label="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <path d="M3 11l18-8-8 18-2-7-8-3z" fill="currentColor" />
            </svg>
          </button>
        )}
      </form>
    </NoteLinksProvider>
  );
}

/** The model that wrote the last answer in a saved chat. */
function lastModelOf(messages: UIMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const meta = messages[i].metadata as { model?: string } | undefined;
    if (meta?.model) return meta.model;
  }
  return null;
}

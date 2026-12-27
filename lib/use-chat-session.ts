"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { AUTO_FREE, labelFor, markRefused, resolveModel } from "./catalog";
import { filtersOf, lastQuestion, saveTurn, type MetaEvt } from "./chats";
import type { Filters, MessageMeta } from "./engine/protocol";
import { explainError, isPrivacyRefusal, rawError, settingsFor } from "./errors";
import { repairHistory } from "./history";
import { excludedAnywhere, excludedIn, getSettings } from "./settings";
import { createVaultTransport } from "./transport";
import { useCatalog } from "./use-catalog";
import type { Workspace } from "./workspace";

export interface SessionOptions {
  id: string;
  initialMessages: UIMessage[];
  initialEvents: MetaEvt[];
  workspace: Workspace;
  vaultLabel: string;
  apiKey: string;
  /** The saved choice: a fixed model, or "Best free". */
  pref: string;
  /** For the next question. An answer keeps the ones its question was sent with. */
  filters: Filters;
  /** The person's own instructions for the assistant. */
  extra: string;
  onSaved: () => void;
}

/** The model that wrote the last answer in a saved chat. */
function lastModelOf(messages: UIMessage[]): string | null {
  return messages.flatMap((m) => (m.metadata as MessageMeta | undefined)?.model ?? []).at(-1) ?? null;
}

/** A chat keeps the free model it started with, unless that model has a problem. */
function useSessionModel(pref: string) {
  const { best, notice } = useCatalog();
  const [started, setStarted] = useState<{ pref: string; model: string } | null>(null);
  const replaced = notice && notice.reason !== "better" ? notice.from : null;
  // forget it for good, or dismissing the notice would bring the old model back
  useEffect(() => {
    if (replaced) setStarted((s) => (s?.model === replaced ? null : s));
  }, [replaced]);
  const kept = started?.pref === pref && started.model !== replaced ? started.model : null;
  const model = pref === AUTO_FREE ? (kept ?? best.current ?? AUTO_FREE) : resolveModel(pref);
  return { model, start: () => setStarted({ pref, model }) };
}

export function useChatSession(opts: SessionOptions) {
  const { id, workspace, apiKey, pref } = opts;
  const { model, start } = useSessionModel(pref);
  // the transport lives as long as the chat, so it reads the latest of these
  const live = useRef({ ...opts, model });
  live.current = { ...opts, model };

  const messagesRef = useRef<UIMessage[]>(opts.initialMessages);
  // markers shown between messages, never sent to the model
  const [events, setEventState] = useState<MetaEvt[]>(opts.initialEvents);
  const eventsRef = useRef(events);
  const setEvents = useCallback((next: MetaEvt[]) => {
    eventsRef.current = next;
    setEventState(next);
  }, []);
  // the model the last message was actually sent to
  const sentTo = useRef(lastModelOf(opts.initialMessages) ?? model);

  const asked = useRef<Filters>({}); // what the current question is limited to
  const causeRef = useRef<unknown>(null);
  const transport = useMemo(
    () =>
      createVaultTransport({
        apiKey,
        chatId: id,
        engine: workspace.engine,
        getModel: () => live.current.model,
        getFilters: () => asked.current,
        getExtra: () => live.current.extra,
        allowTraining: () => getSettings().allowTraining,
        getOptions: () => getSettings().chat,
        vaultId: workspace.vaultId,
        getLeftOut: () => excludedIn(getSettings(), workspace.vaultId),
        getLeftOutAnywhere: () => excludedAnywhere(getSettings()),
        onCompact: () => {
          if (eventsRef.current.at(-1)?.kind === "compact") return;
          const afterId = messagesRef.current.at(-1)?.id ?? null;
          setEvents([...eventsRef.current, { id: `c${Date.now()}`, kind: "compact", afterId }]);
        },
        // the SDK passes on only a generic message, so keep the real error
        onError: (err) => {
          causeRef.current = err;
          return err instanceof Error ? err.message : String(err);
        },
      }),
    [apiKey, id, workspace, setEvents],
  );

  const persist = useCallback(
    async (messages: UIMessage[], { late }: { late: boolean }) => {
      const { model: used, vaultLabel, onSaved } = live.current;
      await saveTurn({ id, messages, model: used, vaultLabel, events: eventsRef.current, late });
      onSaved();
    },
    [id],
  );

  const { messages, sendMessage, regenerate, stop, status, setMessages } = useChat({
    id,
    // saved messages are generic, while useChat expects the agent's own tools
    messages: repairHistory(opts.initialMessages) as never,
    transport,
    onFinish: ({ messages, isError }) => {
      if (isError) return; // onError saves this turn, with its error
      const clean = repairHistory(messages as UIMessage[]);
      if (clean !== messages) setMessages(clean as never);
      void persist(clean, { late: true });
    },
    onError: (reported) => {
      const err = causeRef.current ?? reported;
      causeRef.current = null;
      console.error("[askvault] send error:", err);
      const clean = repairHistory(messagesRef.current);
      messagesRef.current = clean;
      setMessages(clean as never);

      const failed = live.current.model;
      if (isPrivacyRefusal(err) && live.current.pref === AUTO_FREE) void markRefused(failed);
      setEvents([
        ...eventsRef.current,
        {
          id: `e${Date.now()}`,
          kind: "error",
          reason: explainError(err, failed),
          detail: rawError(err),
          model: failed,
          settings: settingsFor(err, failed),
          afterId: clean.at(-1)?.id ?? null,
        },
      ]);
      void persist(clean, { late: true });
    },
  });
  messagesRef.current = messages;

  // save the question as soon as it is sent, so closing the tab can't lose it
  useEffect(() => {
    if (status === "submitted") void persist(repairHistory(messagesRef.current), { late: false });
  }, [status, persist]);

  const busy = status === "submitted" || status === "streaming";

  function send(text: string) {
    if (!text.trim() || busy) return;
    // not awaited: the folder is checked while the model decides what to look up
    void workspace.engine.sync().catch(() => {});
    if (messages.length > 0 && model !== sentTo.current)
      setEvents([
        ...eventsRef.current,
        { id: `m${Date.now()}`, kind: "model", label: labelFor(model), afterId: messages.at(-1)?.id ?? null },
      ]);
    sentTo.current = model;
    asked.current = opts.filters;
    start();
    void sendMessage({ text, metadata: { createdAt: new Date().toISOString(), filters: opts.filters } } as never);
  }

  function retry() {
    setEvents(eventsRef.current.slice(0, -1)); // the error being retried
    sentTo.current = model;
    asked.current = filtersOf(lastQuestion(messages as UIMessage[]));
    void regenerate();
  }

  return { messages: messages as UIMessage[], events, model, busy, send, retry, stop };
}

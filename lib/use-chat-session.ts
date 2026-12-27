"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { soundPieces } from "@/app/lib/sources";
import { aboutChat, chosenBy } from "./about-app";
import { linkedPaths, onlyLinked } from "./attach/links";
import { attachedIn, isOnlyLinked } from "./attach/send";
import { ATTACHED, type Outgoing, type QuestionMeta } from "./attach/types";
import { AUTO_FREE, labelFor, markRefused, resolveModel } from "./catalog";
import { filtersOf, lastQuestion, saveTurn, type MetaEvt } from "./chats";
import type { EffortChoice } from "./effort";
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
  /** The choice that counts here: a fixed model, or "Best free". */
  pref: string;
  /** Set when that choice belongs to this chat alone. */
  own: string | null;
  /** How long the model should think, when that was chosen for this chat alone. */
  effort: EffortChoice | null;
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

/** The markers that go with these messages, when what came after them is gone. One about a new model belongs to the question below it. */
function eventsOf(kept: UIMessage[], events: MetaEvt[]): MetaEvt[] {
  const ids = new Set(kept.map((m) => m.id));
  const last = kept.at(-1)?.id;
  return events.filter((e) => last && (e.afterId === null || ids.has(e.afterId)) && !(e.kind === "model" && e.afterId === last));
}

/** A question as it is kept in the chat. Everything needed to send it again is in it. */
function questionFrom({ text, attached = [], only, format }: Outgoing, filters: Filters, vaultId: string) {
  const metadata: QuestionMeta = {
    createdAt: new Date().toISOString(),
    filters,
    ...(attached.length && { vaultId, ...(only && { only }) }),
    ...(format && { format }),
  };
  const words = text.trim() ? [{ type: "text", text }] : [];
  return { role: "user", metadata, parts: [...words, ...attached.map((data) => ({ type: ATTACHED, data }))] } as unknown as UIMessage;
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
  // and how long it was asked to think, which holds for the whole answer
  const sentWith = useRef<EffortChoice>("usual");

  const asked = useRef<UIMessage | undefined>(undefined); // the question being answered, which holds its own limits
  const linkedNow = () => soundPieces(attachedIn(asked.current));
  const causeRef = useRef<unknown>(null);
  const transport = useMemo(
    () =>
      createVaultTransport({
        apiKey,
        chatId: id,
        engine: workspace.engine,
        getModel: () => live.current.model,
        getFilters: () => filtersOf(asked.current),
        getLinked: () => linkedPaths(linkedNow()),
        getOnly: () => (isOnlyLinked(asked.current) ? onlyLinked(linkedNow()) : null),
        getExtra: () => live.current.extra,
        allowTraining: () => getSettings().allowTraining,
        getOptions: () => getSettings().chat,
        getEffort: () => sentWith.current,
        getAbout: async () => {
          const { pref, own, effort } = live.current;
          const status = await workspace.engine.status();
          const all = messagesRef.current;
          const messages = all.slice(0, all.map((m) => m.role).lastIndexOf("user") + 1); // without the answer being written
          return aboutChat({ model: sentTo.current, chosenBy: chosenBy(pref, own), effort: { asked: sentWith.current, own: effort !== null }, settings: getSettings(), vaultId: workspace.vaultId, status, messages });
        },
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
      const { model: used, vaultLabel, own, effort, onSaved } = live.current;
      await saveTurn({ id, messages, model: used, vaultLabel, events: eventsRef.current, pref: own, effort, late });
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

  function send(outgoing: Outgoing) {
    if ((!outgoing.text.trim() && !outgoing.attached?.length) || busy) return;
    // not awaited: the folder is checked while the model decides what to look up
    void workspace.engine.sync().catch(() => {});
    const all = messages as UIMessage[];
    const at = outgoing.replaces ? all.findIndex((m) => m.role === "user" && m.id === outgoing.replaces) : -1;
    const before = at < 0 ? all : all.slice(0, at);
    if (at >= 0) {
      // not with sendMessage's own `messageId`, which would be saved as a part of the question
      setMessages(before as never);
      setEvents(eventsOf(before, eventsRef.current));
      sentTo.current = lastModelOf(before) ?? model;
    }
    if (before.length > 0 && model !== sentTo.current)
      setEvents([
        ...eventsRef.current,
        { id: `m${Date.now()}`, kind: "model", label: labelFor(model), afterId: before.at(-1)?.id ?? null },
      ]);
    sentTo.current = model;
    sentWith.current = opts.effort ?? getSettings().effort;
    asked.current = questionFrom(outgoing, opts.filters, workspace.vaultId);
    start();
    void sendMessage(asked.current as never);
  }

  function retry() {
    setEvents(eventsRef.current.slice(0, -1)); // the error being retried
    sentTo.current = model;
    sentWith.current = opts.effort ?? getSettings().effort;
    asked.current = lastQuestion(messages as UIMessage[]);
    void regenerate();
  }

  return { messages: messages as UIMessage[], events, model, busy, send, retry, stop };
}

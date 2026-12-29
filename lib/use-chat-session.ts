"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { soundPieces } from "@/app/lib/sources";
import { aboutChat, chosenBy } from "./about-app";
import type { Scope } from "./analysis/types";
import { linkedPaths, onlyLinked } from "./attach/links";
import { attachedIn, isOnlyLinked, mayUseWeb } from "./attach/send";
import { ATTACHED, type Linked, type Outgoing, type QuestionMeta } from "./attach/types";
import { AUTO_FREE, labelFor, markRefused, resolveModel } from "./catalog";
import { filtersOf, getChat, getPicture, lastQuestion, saveTurn, setThorough, type MetaEvt } from "./chats";
import type { EffortChoice } from "./effort";
import type { Filters, MessageMeta } from "./engine/protocol";
import { explainError, isPrivacyRefusal, rawError, settingsFor } from "./errors";
import { repairHistory } from "./history";
import { withNotes, type Sources } from "./keep";
import { excludedAnywhere, excludedIn, getSettings } from "./settings";
import { keepReports, reportsIn, thoroughIn, thoroughTurn, withThorough, type Thorough } from "./thorough";
import { EMPTY } from "./memory/graph";
import { teacherFor } from "./memory/teacher";
import { createVaultTransport } from "./transport";
import { useMemory } from "./use-memory";
import { useCatalog } from "./use-catalog";
import type { Workspace } from "./workspace";

export interface SessionOptions {
  id: string;
  initialMessages: UIMessage[];
  initialEvents: MetaEvt[];
  workspace: Workspace;
  vaultLabel: string;
  /** The choice that counts here: a fixed model, or "Best free". */
  pref: string;
  /** Set when that choice belongs to this chat alone. */
  own: string | null;
  /** How long the model should think, when that was chosen for this chat alone. */
  effort: EffortChoice | null;
  /** Whether the memory is used in this chat. */
  remembers: boolean;
  /** Whether a new chat is saved as a hidden one, see lib/hidden.ts. */
  outOfSight: boolean;
  /** For the next question. An answer keeps the ones its question was sent with. */
  filters: Filters;
  /** A stored version of the same messages that came in since. */
  stored?: UIMessage[];
  /** The person's own instructions for the assistant. */
  extra: string;
  /** `own` is this chat, when something was just said in it. */
  onSaved: (own?: string) => void;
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
function questionFrom({ text, attached = [], only, format, web, estimate }: Outgoing, filters: Filters, vaultId: string) {
  const metadata: QuestionMeta = {
    createdAt: new Date().toISOString(),
    filters,
    ...(attached.length && { vaultId, ...(only && { only }) }),
    ...(format && { format }),
    ...(web && { web }),
    ...(estimate && { estimate }),
  };
  const words = text.trim() ? [{ type: "text", text }] : [];
  return { role: "user", metadata, parts: [...words, ...attached.map((data) => ({ type: ATTACHED, data }))] } as unknown as UIMessage;
}

/** A question that is answered with a report, once the person has seen what it reads. */
export interface ThoroughQuestion {
  text: string;
  scope: Scope;
  filters: Filters;
  links?: Linked[];
  /** The question this one takes the place of. Everything after it goes too. */
  replaces?: string;
}

/** An answer that came to nothing isn't kept, but it was paid for. So its question holds what it cost. */
function withLost(messages: UIMessage[], kept: UIMessage[]): UIMessage[] {
  const [gone, question] = [messages.at(-1), kept.at(-1)];
  const usage = gone?.role === "assistant" ? (gone.metadata as MessageMeta | undefined)?.usage : undefined;
  if (!usage?.cost || question?.role !== "user" || kept.some((m) => m.id === gone!.id)) return kept;
  const { lost } = (question.metadata ?? {}) as Partial<QuestionMeta>;
  const sum = { tokens: (lost?.tokens ?? 0) + usage.input, cost: (lost?.cost ?? 0) + usage.cost };
  return [...kept.slice(0, -1), { ...question, metadata: { ...(question.metadata as object), lost: sum } }];
}

/** Ticks come fast after one another, and are saved together. */
const SETTLE = 600;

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
  const { id, workspace, pref } = opts;
  const { model, start } = useSessionModel(pref);
  const { memory, meaning } = useMemory();
  // the transport lives as long as the chat, so it reads the latest of these
  const live = useRef({ ...opts, model, memory, meaning });
  live.current = { ...opts, model, memory, meaning };
  const memoryNow = () => (live.current.remembers && getSettings().memory.use ? live.current.memory : null);

  const messagesRef = useRef<UIMessage[]>(opts.initialMessages);
  const setMessagesRef = useRef<(change: (all: UIMessage[]) => UIMessage[]) => void>(() => {});
  const held = useRef(new Set<string>()).current; // every message that was ever shown here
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
  const webNow = () => mayUseWeb(asked.current);
  const causeRef = useRef<unknown>(null);
  const sources = useMemo<Sources>(
    () => ({ engine: workspace.engine, files: workspace.files, picture: (picture) => getPicture(id, picture), leftOut: () => excludedIn(getSettings(), workspace.vaultId) }),
    [id, workspace],
  );
  const [tryNumber, setTryNumber] = useState<number | null>(null); // from the second on, while it runs
  const transport = useMemo(
    () =>
      createVaultTransport({
        chatId: id,
        engine: workspace.engine,
        getModel: () => live.current.model,
        getFilters: () => filtersOf(asked.current),
        getLinked: () => linkedPaths(linkedNow()),
        getOnly: () => (isOnlyLinked(asked.current) ? onlyLinked(linkedNow()) : null),
        getWeb: webNow,
        getExtra: () => live.current.extra,
        allowTraining: () => getSettings().allowTraining,
        getOptions: () => getSettings().chat,
        getEffort: () => sentWith.current,
        getHelps: () => getSettings().helps,
        getMemory: memoryNow,
        getClose: async (question) => (await live.current.meaning?.closeTo(memoryNow()?.graph ?? EMPTY, question)) ?? [],
        getTeacher: (signal) => teacherFor(signal, live.current.model),
        onTry: setTryNumber,
        getAbout: async () => {
          const { pref, own, effort } = live.current;
          const status = await workspace.engine.status();
          const all = messagesRef.current;
          const messages = all.slice(0, all.map((m) => m.role).lastIndexOf("user") + 1); // without the answer being written
          const reports = new Map(await Promise.all(reportsIn(messages).map(async (id) => [id, await workspace.analysis.get(id)] as const)));
          return aboutChat({ findReport: (id) => reports.get(id), model: sentTo.current, chosenBy: chosenBy(pref, own), effort: { asked: sentWith.current, own: effort !== null }, settings: getSettings(), vaultId: workspace.vaultId, status, messages, web: webNow() });
        },
        vaultId: workspace.vaultId,
        sources,
        getReport: (id) => workspace.analysis.get(id),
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
    [id, workspace, sources, setEvents],
  );

  /** Shows the readings that were started in another tab or on another device since. */
  const takeReports = useCallback((stored: UIMessage[]) => {
    if (keepReports(messagesRef.current, stored) !== messagesRef.current) setMessagesRef.current((all) => keepReports(all, stored));
  }, []);

  useEffect(() => {
    if (opts.stored) takeReports(opts.stored);
  }, [opts.stored, takeReports]);

  /** Why this chat can't be saved at all. What only takes longer is with the desk, which tries again. */
  const [notSaved, setNotSaved] = useState<string | null>(null);
  const persist = useCallback(
    async (messages: UIMessage[], { late }: { late: boolean }) => {
      const { model: used, vaultLabel, own, effort, remembers, outOfSight, onSaved } = live.current;
      try {
        takeReports(await saveTurn({ id, messages, model: used, vaultLabel, events: eventsRef.current, pref: own, effort, memory: remembers, hidden: outOfSight, held, late }));
        setNotSaved(null);
      } catch (err) {
        setNotSaved(err instanceof Error ? err.message : String(err));
      }
      onSaved(id);
    },
    [id, held, takeReports],
  );

  const { messages, sendMessage, regenerate, stop, status, setMessages } = useChat({
    id,
    // saved messages are generic, while useChat expects the agent's own tools
    messages: repairHistory(opts.initialMessages) as never,
    transport,
    onFinish: ({ messages, isError }) => {
      if (isError) return; // onError saves this turn, with its error
      const clean = withLost(messages as UIMessage[], repairHistory(messages as UIMessage[]));
      if (clean !== messages) setMessages(clean as never);
      void persist(clean, { late: true });
    },
    onError: (reported) => {
      const err = causeRef.current ?? reported;
      causeRef.current = null;
      console.error("[askvault] send error:", err);
      const clean = withLost(messagesRef.current, repairHistory(messagesRef.current));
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
  for (const { id } of messages) held.add(id);
  setMessagesRef.current = setMessages as never;

  // a saved chat only names its notes, so their text is put back, one message at a time. What is said from now on has it
  useEffect(() => {
    let isOver = false;
    void (async () => {
      for (const message of messagesRef.current) {
        const [whole] = await withNotes([message], sources);
        if (isOver) return;
        if (whole !== message) setMessagesRef.current((all) => all.map((m) => (m === message ? whole : m)));
      }
    })();
    return () => void (isOver = true);
  }, [sources]);

  // save the question as soon as it is sent, so closing the tab can't lose it
  useEffect(() => {
    if (status === "submitted") void persist(repairHistory(messagesRef.current), { late: false });
  }, [status, persist]);

  const busy = status === "submitted" || status === "streaming";
  useEffect(() => {
    if (!busy) setTryNumber(null); // also when it was stopped while waiting for the next try
  }, [busy]);

  /** The messages a new question comes after. An earlier question that it replaces goes, with all that followed. */
  function before(replaces: string | undefined): UIMessage[] {
    const all = messages as UIMessage[];
    const at = replaces ? all.findIndex((m) => m.role === "user" && m.id === replaces) : -1;
    if (at < 0) return all;
    const kept = all.slice(0, at);
    // not with sendMessage's own `messageId`, which would be saved as a part of the question
    setMessages(kept as never);
    setEvents(eventsOf(kept, eventsRef.current));
    sentTo.current = lastModelOf(kept) ?? model;
    return kept;
  }

  function send(outgoing: Outgoing, filters = opts.filters) {
    if ((!outgoing.text.trim() && !outgoing.attached?.length) || busy) return;
    // not awaited: the folder is checked while the model decides what to look up
    void workspace.engine.sync().catch(() => {});
    const earlier = before(outgoing.replaces);
    if (lastModelOf(earlier) && model !== sentTo.current)
      setEvents([
        ...eventsRef.current,
        { id: `m${Date.now()}`, kind: "model", label: labelFor(model), afterId: earlier.at(-1)?.id ?? null },
      ]);
    sentTo.current = model;
    sentWith.current = opts.effort ?? getSettings().effort;
    asked.current = questionFrom(outgoing, filters, workspace.vaultId);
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

  // ---- Thorough: the model isn't asked here, lib/analysis does that once the person has agreed

  function askThorough({ replaces, scope, filters, ...question }: ThoroughQuestion) {
    if (!question.text.trim() || busy) return;
    const all = [...before(replaces), ...thoroughTurn(question, scope, filters, workspace.vaultId)];
    messagesRef.current = all;
    setMessages(all as never);
    void persist(all, { late: false });
  }

  const unsaved = useRef<{ messageId: string; data: Thorough; timer: ReturnType<typeof setTimeout> } | null>(null);
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => void (isOpen.current = false);
  }, []);
  const saveChoice = useCallback(() => {
    const waiting = unsaved.current;
    if (!waiting) return;
    clearTimeout(waiting.timer);
    unsaved.current = null;
    const { messageId, data } = waiting;
    const { report } = data;
    void setThorough(id, messageId, data, report && workspace.vaultId).then(async (holds) => {
      // another device deleted the chat, but the person has it open and has just agreed to this. So it is saved again, as with a new question
      const isShown = () => isOpen.current && messagesRef.current.some((m) => m.id === messageId);
      if (report && !holds && isShown() && !(await getChat(id)) && isShown()) return persist(messagesRef.current, { late: false });
      // the chat was deleted here, or this was started in another tab as well
      if (report && holds?.report !== report) void workspace.analysis.pause(report).catch(() => {});
      if (holds?.report && holds.report !== report) setMessagesRef.current((all) => all.map((m) => (m.id === messageId ? withThorough(m, holds) : m)));
      live.current.onSaved();
    });
  }, [id, workspace, persist]);
  useEffect(() => saveChoice, [saveChoice]); // when the chat closes

  /** Changes a thorough answer. Safe while another answer is written, which only touches the last message. */
  const change = useCallback(
    (messageId: string, data: Thorough) => {
      setMessages((all) => (all as UIMessage[]).map((m) => (m.id === messageId ? withThorough(m, data, data.report && workspace.vaultId) : m)) as never);
      if (unsaved.current?.messageId !== messageId) saveChoice();
      if (unsaved.current) clearTimeout(unsaved.current.timer);
      unsaved.current = { messageId, data, timer: setTimeout(saveChoice, SETTLE) };
      if (data.report) saveChoice(); // it costs money, so it is never lost
    },
    [setMessages, saveChoice, workspace],
  );

  /** Whether this reading was already started in another tab. Then its report shows here from now on. */
  const isStarted = useCallback(
    async (messageId: string): Promise<boolean> => {
      const stored = (await getChat(id).catch(() => null))?.messages ?? [];
      if (!thoroughIn(stored.find((m) => m.id === messageId))?.report) return false;
      takeReports(stored);
      live.current.onSaved();
      return true;
    },
    [id, takeReports],
  );

  return { messages: messages as UIMessage[], events, model, busy, tryNumber, notSaved, send, askThorough, change, isStarted, retry, stop };
}

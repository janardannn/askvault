"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UIMessage } from "ai";
import { chatCost, NO_COST, type ChatCost } from "@/app/lib/cost";
import { quotesNotFound, quoteWarning } from "@/app/lib/quote-check";
import { soundPieces, sourcesOf, sourcesOfReport, type Source } from "@/app/lib/sources";
import type { Report } from "@/lib/analysis/types";
import { linksOf } from "@/lib/attach/links";
import { attachedIn, roomFor } from "@/lib/attach/send";
import type { Outgoing, QuestionMeta } from "@/lib/attach/types";
import type { Suggestion as Suggested } from "@/lib/chat-tools";
import { filtersOf, lastQuestion, limitsOf, type MetaEvt, type StoredChat } from "@/lib/chats";
import { findModel } from "@/lib/catalog";
import { cachedContextLength, getContextLength } from "@/lib/context";
import { lookedFor, mostOf, sizeOf } from "@/lib/memory/recall";
import { useChatAlong } from "@/lib/memory/use-along";
import { sendCost } from "@/lib/send-cost";
import type { EffortChoice } from "@/lib/effort";
import type { Filters, MessageMeta } from "@/lib/engine/protocol";
import { getSettings, memoryMeaningIsOn, useSettings } from "@/lib/settings";
import { isWhole, onlyIn, reportsIn, thoroughIn, withReports } from "@/lib/thorough";
import { useActions, type Mode } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useChatSession, type ThoroughQuestion } from "@/lib/use-chat-session";
import { useGraph, useMemory, useSafeState } from "@/lib/use-memory";
import { useThorough } from "@/lib/use-thorough";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { contextUsage, sizeOfChat, type CtxUsage } from "@/lib/usage";
import { ModelNotice } from "../ModelNotice";
import { WideReport } from "../thorough/WideReport";
import { Composer, type Draft, type Sending } from "./Composer";
import { cutShort, Messages, textOf } from "./Messages";
import { useNoteIndex } from "./NoteLinks";
import { StartPage } from "./StartPage";
import { usePlace } from "./use-place";
import type { Unsent } from "./use-question";

/** What the rest of the window shows about the chat in front. */
export interface ChatInfo {
  started: boolean;
  ids: string[]; // of its messages
  busy: boolean;
  /** Of a question that isn't sent yet, because what it links to is read first. */
  sending: Sending;
  cost: ChatCost;
  usage: CtxUsage;
  sources: Source[];
  /** Thorough answers whose reading hasn't started, by message, and the reports there are. */
  plans: string[];
  reports: string[];
}

export const emptyInfo = (model: string): ChatInfo => ({
  started: false,
  ids: [],
  busy: false,
  sending: null,
  cost: NO_COST,
  usage: contextUsage([], model, getSettings().chat.space),
  sources: [],
  plans: [],
  reports: [],
});

/** What isn't sent yet in one chat, for as long as the tab is open. */
export interface KeptDraft extends Unsent {
  /** Set for a chat without any question, with its own choices. No list has it. */
  fresh?: { pref: string | null; effort: EffortChoice | null; memory: boolean; hidden: boolean };
}

export interface ChatViewProps {
  id: string;
  /** Another chat is in front. */
  hidden: boolean;
  /** One of the hidden chats, see lib/hidden.ts. */
  outOfSight: boolean;
  initialMessages: UIMessage[];
  initialEvents: MetaEvt[];
  /** A stored version of the same messages that came in since. */
  stored?: UIMessage[];
  /** The chat was open already, and is drawn anew. */
  again?: boolean;
  pref: string;
  /** Set when that choice belongs to this chat alone. */
  own: string | null;
  /** The same for how long the model thinks. */
  effort: EffortChoice | null;
  /** Whether the memory is used in this chat. */
  remembers: boolean;
  onRemembers: (on: boolean) => void;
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
  /** The ones that may be shown in lists. */
  listed: { chats: StoredChat[] | null; reports: Report[] | null };
  /** A report to bring into view. A new `key` does it again. */
  goTo: { key: number; report: string } | null;
  /** The report that has the whole window. */
  wide: string | null;
  notice: React.ReactNode;
  onSaved: (own?: string) => void;
  /** null when the chat closes. */
  onInfo: (id: string, info: ChatInfo | null) => void;
  onShowSources: () => void;
}

export function ChatView(props: ChatViewProps) {
  const { id, hidden, onInfo, onShowSources, filters, drafts, own, effort } = props;
  const workspace = useWorkspace();
  const vault = useVault();
  const { setFilters, draft, edit, readWide } = useActions();
  const { reports: all } = useThorough();
  const reports = useMemo(() => all && all.filter(isWhole), [all]);
  const idx = useNoteIndex();
  const session = useChatSession({ ...props, workspace, vaultLabel: vault.label });
  const { messages, events, model, busy } = session;
  useChatAlong({ learns: props.remembers && !props.outOfSight, messages, busy, model, idx });
  const { space, reuse } = useSettings().chat;
  const { memory } = useMemory();
  const isLocked = useSafeState().is === "closed";
  const { memory: { use: uses }, starts } = useSettings();
  const room = roomFor(cachedContextLength(model), space);
  const withReportsIn = (room: number) => reports && withReports(messages, (id) => reports.find((r) => r.id === id), { vaultId: workspace.vaultId, room });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const read = useMemo(() => withReportsIn(room), [messages, reports, workspace.vaultId, room]);
  // an earlier answer may have been written with more room, so its quotes are looked for in all of a report
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const whole = useMemo(() => withReportsIn(Infinity), [messages, reports, workspace.vaultId]);

  // the newest answer, until another one is chosen
  const [chosen, setChosen] = useState<string | null>(null);
  const newest = messages.filter((m) => m.role === "assistant").at(-1)?.id ?? null;
  const selected = messages.some((m) => m.id === chosen) ? chosen : newest;
  const at = messages.findIndex((m) => m.id === selected);
  const selectedParts = messages[at]?.parts;
  const thorough = thoroughIn(messages[at]);
  const report = thorough?.report && reports?.find((r) => r.id === thorough.report);
  const asked = lastQuestion(messages.slice(0, Math.max(at, 0)));
  const sources = useMemo(
    () => (report ? sourcesOfReport(report, idx) : sourcesOf(selectedParts ?? [], idx, attachedIn(asked))),
    [report, selectedParts, idx, asked],
  );

  const [sending, setSending] = useState<Sending>(null);
  const info = useInfo(messages, read ?? messages, reports, model, busy, sending, sources);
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
      const { length } = quotesNotFound(whole ?? messages, messages.length - 1, memory?.graph);
      const last = messages.at(-1);
      const cut = (last?.metadata as Partial<MessageMeta> | undefined)?.cut;
      const ended = !last || !cut ? "Answer ready" : hidden ? "The answer in another chat isn’t finished." : cutShort(cut === "limit", !textOf(last));
      announce(length ? `${ended.replace(/\.$/, "")}. ${quoteWarning(length)}` : ended);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, events, messages, hidden]);

  const { stream, onScroll, toEnd, goTo: scrollTo } = usePlace({ messages, reports, events, busy, isShown: !hidden && !props.wide });
  const goTo = hidden ? null : props.goTo;
  useEffect(() => {
    const at = messages.findIndex((m) => thoroughIn(m)?.report === goTo?.report);
    if (!goTo || at < 0) return;
    setChosen(messages[at].id);
    scrollTo(messages[at].id, messages[at - 1]?.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goTo]);

  // a chat that is drawn anew while a report is read wide
  const wasWide = useRef(props.again ? props.wide : null);
  useEffect(() => {
    if (wasWide.current !== props.wide) wasWide.current = null;
  }, [props.wide]);

  function show() {
    toEnd();
    setChosen(null);
    if (props.wide) readWide(null); // the answer comes in the chat
  }
  /** What is thrown away with an earlier question goes on costing money, unless it stops. Also a reading that is only about to go on. */
  function stopFrom(question: string | undefined) {
    const at = question ? messages.findIndex((m) => m.id === question) : -1;
    if (at < 0) return;
    for (const r of onlyIn(id, reportsIn(messages.slice(at)), props.chats)) void workspace.analysis.pause(r).catch(() => {});
  }
  /** What sending it takes, for what is asked in the box and with a button alike. */
  function estimateFor({ text, attached = [], web = false, replaces }: Outgoing) {
    const sees = !!findModel(model)?.sees;
    const linked = attached.reduce((sum, p) => (sees || p.kind !== "picture" ? sum + p.tokens : sum), 0);
    const { total, cost } = sendCost({ model, text, linked, memory: memorySize(text.trim(), replaces), chat: chatSize(replaces), extra: props.extra, web, reuse });
    return { tokens: total, cost };
  }
  function send(question: Outgoing, limits = filters) {
    show();
    stopFrom(question.replaces);
    session.send({ ...question, estimate: estimateFor(question) }, limits);
  }
  function askThorough(question: ThoroughQuestion) {
    show();
    stopFrom(question.replaces);
    session.askThorough(question);
    props.onMode("ask"); // what comes next is mostly about the report
  }

  // the same for as long as the chat is open, so that a tick in one plan doesn't draw every answer again
  const latest = useRef({ send, askThorough, messages });
  latest.current = { send, askThorough, messages };
  const { change, isStarted } = session;
  const webOn = useRef(false); // the switch in the box, also for questions that are asked with a button
  const keepWeb = useCallback((on: boolean) => void (webOn.current = on), []);
  const webNow = () => ({ ...(webOn.current && { web: true }), ...(getSettings().starts.format && { format: getSettings().starts.format }) });
  const tools = useMemo(
    () => ({
      model,
      onChange: change,
      isStarted,
      onQuick: (question: UIMessage, answer: UIMessage) => {
        const { links = [] } = (question.metadata ?? {}) as Partial<QuestionMeta>;
        const again = { text: textOf(question), filters: limitsOf(question, answer) };
        // what was linked has to be read first, and can be more than fits. And what was asked since would go without a word
        if (links.length || latest.current.messages.at(-1)?.id !== answer.id) edit({ id: question.id, links, ...again });
        else latest.current.send({ text: again.text, ...webNow(), replaces: question.id }, again.filters);
      },
    }),
    [model, change, isStarted, edit],
  );
  const goThrough = useCallback(
    (question: UIMessage) => {
      const [text, filters, links] = [textOf(question), filtersOf(question), linksOf(soundPieces(attachedIn(question)))];
      if (links.length) draft(text, { mode: "thorough", filters, links });
      else latest.current.askThorough({ text, scope: { kind: "relevant", filters }, filters });
    },
    [draft],
  );

  /** The assistant's own offer. Its question holds what the chat was about, so it can stand alone. */
  const takeUp = useCallback(
    ({ question: text, filters }: Suggested, asked: UIMessage) => {
      const links = linksOf(soundPieces(attachedIn(asked)));
      if (links.length) draft(text, { mode: "thorough", filters, links });
      else latest.current.askThorough({ text, scope: { kind: "relevant", filters }, filters });
    },
    [draft],
  );
  const reply = useCallback((text: string) => latest.current.send({ text, ...webNow() }), []);

  const chatSize = useCallback(
    (replaces?: string) => {
      const all = read ?? messages;
      const at = replaces ? all.findIndex((m) => m.id === replaces) : -1;
      return sizeOfChat(at < 0 ? all : all.slice(0, at), model, space);
    },
    [read, messages, model, space],
  );
  const graph = useGraph();
  const byMeaning = memoryMeaningIsOn(useSettings(), workspace.vaultId);
  const most = useMemo(() => (byMeaning ? mostOf(graph) : null), [byMeaning, graph]);
  const isUsed = !!memory && uses && props.remembers;
  const memorySize = useCallback(
    (text: string, replaces?: string) => {
      if (!isUsed) return null;
      const at = replaces ? messages.findIndex((m) => m.id === replaces) : -1;
      const before = (at < 0 ? messages : messages.slice(0, at)).filter((m) => m.role === "user").at(-1);
      return most ?? sizeOf(graph, lookedFor(text, before?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n")));
    },
    [isUsed, messages, most, graph],
  );
  const empty = messages.length === 0;
  const keepUnsent = useCallback(
    (now: Unsent | null) => void (now ? drafts.set(id, { ...now, ...(empty && { fresh: { pref: own, effort, memory: props.remembers, hidden: props.outOfSight } }) }) : drafts.delete(id)),
    [drafts, id, empty, own, effort, props.remembers, props.outOfSight],
  );
  return (
    <div className="view chat-view" hidden={hidden}>
      {props.wide && reports?.some((r) => r.id === props.wide) && <WideReport key={props.wide} report={reports.find((r) => r.id === props.wide)!} calm={wasWide.current === props.wide} />}
      <div
        ref={stream}
        className="stream"
        hidden={!!props.wide}
        onScroll={onScroll}
      >
        <div className="column">
          {empty ? (
            <StartPage mode={props.mode} chats={props.listed.chats ?? []} reports={props.listed.reports ?? []} onAsk={(text) => send({ text, ...webNow() })} />
          ) : (
            <Messages
              messages={messages}
              read={whole}
              events={events}
              busy={busy}
              tryNumber={session.tryNumber}
              selected={selected}
              onSources={showSources}
              onRetry={session.retry}
              onThorough={goThrough}
              onSuggested={takeUp}
              onReply={reply}
              tools={tools}
            />
          )}
        </div>
      </div>
      <div className="dock column">
        {props.notice}
        {session.notSaved && (
          <p className="notice notice-bad" role="alert">
            This chat can’t be saved any more, so copy what you want to keep. {session.notSaved}
          </p>
        )}
        <ModelNotice pref={props.pref} onChange={props.onPref} />
        <Composer
          mode={props.mode}
          onMode={props.onMode}
          filters={filters}
          onFilters={setFilters}
          busy={busy}
          active={!hidden}
          model={model}
          chatSize={chatSize}
          memorySize={memorySize}
          extra={props.extra}
          draft={props.draft}
          chatId={id}
          note={props.note}
          unsent={drafts.get(id)}
          web={empty ? starts.web : (lastQuestion(messages)?.metadata as Partial<QuestionMeta> | undefined)?.web === true}
          onWeb={keepWeb}
          remembers={!uses ? null : memory ? props.remembers : isLocked ? "locked" : null}
          onRemembers={props.onRemembers}
          onUnsent={keepUnsent}
          onSending={setSending}
          onSend={send}
          onStop={() => void session.stop()}
          calm={props.again}
          asked={!empty}
          onThorough={(question) => askThorough({ ...question, filters })}
        />
      </div>
    </div>
  );
}

/** Changes identity only when something the rest of the window shows has changed. `read` is what the model would get. */
function useInfo(messages: UIMessage[], read: UIMessage[], reports: Report[] | null, model: string, busy: boolean, sending: Sending, sources: Source[]): ChatInfo {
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
    ids: messages.map((m) => m.id),
    busy,
    sending,
    cost: chatCost(messages, (id) => reports?.find((r) => r.id === id)),
    usage: contextUsage(read, model, space),
    sources,
    plans: messages.flatMap((m) => (thoroughIn(m) && !thoroughIn(m)!.report ? [m.id] : [])),
    reports: reportsIn(messages),
  };
  const key = JSON.stringify([
    next.ids, busy, sending, next.cost, next.usage.pct, next.usage.budget, next.usage.window, next.plans, next.reports,
    sources.map((s) => [s.path, s.cited, s.read, s.sections.length, s.linked?.length]),
  ]);
  const kept = useRef({ key: "", info: next });
  if (kept.current.key !== key) kept.current = { key, info: next };
  return kept.current.info;
}

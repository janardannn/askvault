"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cleanFilters } from "@/app/lib/filters";
import { buildNoteIndex } from "@/app/lib/note-index";
import { keyOf } from "@/lib/attach/links";
import { buildExtraInstructions, useAgentConfig } from "@/lib/agent-config";
import { resolveModel } from "@/lib/catalog";
import { getChat, newChatId, setChatEffort, setChatMemory, setChatModel, type StoredChat } from "@/lib/chats";
import type { EffortChoice } from "@/lib/effort";
import type { FolderSource } from "@/lib/folder";
import { HiddenContext, hiddenIn, type HiddenState } from "@/lib/hidden";
import { chatFor, onlyIn, reportsIn } from "@/lib/thorough";
import { isLeftOut } from "@/lib/vault-browser";
import { embedBatch } from "@/lib/engine/embed";
import { hasNotes } from "@/lib/engine/none";
import { Meaning } from "@/lib/memory/meaning";
import { learnsFromOpened, teacherFor } from "@/lib/memory/teacher";
import { useAlong, useReportsAlong } from "@/lib/memory/use-along";
import { useLearning } from "@/lib/memory/use-learning";
import { engineConfig, excludedIn, getSettings, memoryMeaningIsOn, saveSettings, useSettings } from "@/lib/settings";
import { ActionsContext, type Actions, type Mode, type NoteTarget, type SettingsSection } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useCatalog } from "@/lib/use-catalog";
import { CopyContext, useCopy } from "@/lib/use-copy";
import { useLayout, useLimits, useMedia } from "@/lib/use-layout";
import { useLibrary } from "@/lib/use-library";
import { MemoryContext, useMemory } from "@/lib/use-memory";
import { useNaming } from "@/lib/use-naming";
import { useReportNews } from "@/lib/use-report-news";
import { useSessions } from "@/lib/use-sessions";
import { ThoroughContext } from "@/lib/use-thorough";
import { useVaultView, VaultContext } from "@/lib/use-vault";
import { WorkspaceContext } from "@/lib/use-workspace";
import type { Workspace } from "@/lib/workspace";
import { AboutPanel } from "../AboutPanel";
import { ChatView, emptyInfo, type ChatInfo, type KeptDraft } from "../chat/ChatView";
import type { Draft } from "../chat/Composer";
import { NoteIndexContext } from "../chat/NoteLinks";
import { ConstellationField } from "../ConstellationField";
import { MemoryView } from "../memory/MemoryView";
import { SettingsPanel } from "../settings/SettingsPanel";
import { Dialog } from "../ui/Dialog";
import { Broken, ErrorBoundary } from "../ui/ErrorBoundary";
import { Resizer } from "../ui/Resizer";
import { CommandMenu, type Command } from "./CommandMenu";
import { Drawer } from "./Drawer";
import { EngineNotice } from "./EngineNotice";
import { OpenHidden, useFolder, type HiddenFolder } from "./HiddenChats";
import { LeftOutNotice } from "./LeftOutNotice";
import { LockedNotice } from "./LockedNotice";
import { LiveRegion } from "./LiveRegion";
import { NotesNotice } from "./NotesNotice";
import { NotSentNotice } from "./NotSentNotice";
import { RefreshCard } from "./RefreshCard";
import { ReportNotice } from "./ReportNotice";
import { SaveNotice } from "./SaveNotice";
import { SidePanel, type PanelTab } from "./SidePanel";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

/** The chats this is true for. The same set for as long as they are the same. */
function useIds(infos: Record<string, ChatInfo>, is: (info: ChatInfo) => boolean): ReadonlySet<string> {
  const ids = Object.keys(infos).filter((id) => is(infos[id])).join();
  return useMemo(() => new Set(ids ? ids.split(",") : []), [ids]);
}

/** What outlives the notes that are open, so that opening others loses nothing. */
export interface Unfinished {
  /** What isn't sent yet, by chat. */
  drafts: Map<string, KeptDraft>;
  /** The chats made for reports without one. */
  made: Map<string, string>;
  /** The chat that was in front. */
  front: string | null;
}
export const nothingYet = (): Unfinished => ({ drafts: new Map(), made: new Map(), front: null });

export interface ShellProps {
  workspace: Workspace;
  vaultLabel: string;
  pref: string;
  onPref: (model: string) => void;
  /** Asks the browser for the folder again, if it has withdrawn permission. */
  onAllow: () => Promise<boolean>;
  /** Asks which notes to open. */
  onOpenNotes: () => void;
  /** Takes a folder that was chosen once more. */
  onFolder?: (source: FolderSource) => Promise<void>;
  /** Settings to show right away. */
  openAt?: SettingsSection | null;
  /** From the notes that were open before, and for the ones that come after these. */
  unfinished?: Unfinished;
}

export function Shell(props: ShellProps) {
  const { workspace, vaultLabel, pref, onPref, onOpenNotes } = props;
  useCatalog(); // the model in use can change while the app is open
  const vault = useVaultView(workspace, vaultLabel);
  const { notes, status, sync } = vault;
  const noteIndex = useMemo(() => (notes ? buildNoteIndex(vaultLabel, notes.map((n) => n.path)) : null), [notes, vaultLabel]);

  // ---- chats
  const [infos, setInfos] = useState<Record<string, ChatInfo>>({});
  const onInfo = useCallback(
    (id: string, info: ChatInfo | null) =>
      setInfos((all) => {
        const next = { ...all };
        if (info) next[id] = info;
        else delete next[id];
        return next;
      }),
    [],
  );
  const busy = useIds(infos, (i) => i.busy);
  const unfinished = useRef(props.unfinished ?? nothingYet()).current;
  const { drafts, made } = unfinished;
  const [before] = useState(() => {
    const id = unfinished.front;
    return id === null ? null : { id, draft: drafts.get(id) };
  });
  const { sessions, active, startNew, open, toFront, reload, follow, drop, setFilters, setPref, setEffort, setMemory } = useSessions(
    useIds(infos, (i) => i.busy || i.sending !== null),
    before?.draft?.fresh && !before.draft.fresh.hidden ? { id: before.id, filters: before.draft.filters, ...before.draft.fresh } : undefined,
  );
  useEffect(() => {
    if (before && !before.draft?.fresh) void getChat(before.id).then((chat) => chat && !chat.hidden && open(chat, before.draft?.filters), () => {});
  }, [before, open]);
  useEffect(() => void (unfinished.front = active), [unfinished, active]);
  const { filters, pref: own, effort: ownEffort } = sessions.find((s) => s.id === active)!;
  const { effort: sharedEffort } = useSettings();
  const chatPref = own ?? pref;
  const model = resolveModel(chatPref);
  const info = infos[active] ?? emptyInfo(model);
  const library = useLibrary(workspace, (chat, said) => {
    if (!sessions.some((s) => s.id === chat.id)) return;
    const shown = infos[chat.id]; // missing for a moment when it was just opened
    const last = chat.messages.at(-1);
    if (said && !(last && shown?.ids.includes(last.id)) && !shown?.busy && shown?.sending !== "reading") load(chat);
    else follow(chat); // with the readings that were started elsewhere, which must not be started here again
  });
  /** Draws an open chat anew from what is stored. */
  const load = (chat: StoredChat) => {
    if (chat.id === active) setGoTo(null); // or it would go back to a report that was opened before
    reload(chat);
  };
  const { chats, reports, saved } = library;

  // ---- hidden chats
  const [folderOpen, setFolderOpen] = useFolder();
  /** Set while it is asked who is there, with what to do after that. */
  const [asksFolder, setAsksFolder] = useState<{ then?: () => void } | null>(null);
  const [moved, setMoved] = useState(0);
  // what is saved counts, and what is open here only for a chat that isn't saved yet. The same text for as long as they are the same
  const openHidden = sessions.flatMap((s) => ((chats?.find((c) => c.id === s.id) ?? s).hidden ? [[s.id, ...(infos[s.id]?.reports ?? [])].join()] : [])).join(";");
  const hidden = useMemo(() => hiddenIn(chats, openHidden ? openHidden.split(";").map((one) => (([id, ...reports]) => ({ id, reports }))(one.split(","))) : []), [chats, openHidden]);
  const listed = useMemo(() => ({ chats: chats?.filter((c) => !hidden.chats.has(c.id)) ?? null, reports: reports?.filter((r) => !hidden.reports.has(r.id)) ?? null }), [chats, reports, hidden]);
  const hiddenState = useMemo<HiddenState>(() => ({ isOpen: folderOpen, isOut: (kind, id) => !folderOpen && (kind === "chat" ? hidden.chats : hidden.reports).has(id) }), [folderOpen, hidden]);
  const { isOut } = hiddenState;
  /** The chat in front is hidden and its folder has closed, so it has to go. */
  const mustLeave = isOut("chat", active);
  const onSaved = useCallback((own?: string) => void saved(own), [saved]);

  /** Changes the chat in front alone. The model for all chats isn't a choice of its own, so choosing it means following it. */
  const chooseForChat = (id: string) => {
    const next = id === pref ? null : id;
    setPref(next);
    void setChatModel(active, next).then(() => saved());
  };

  const chooseEffort = (next: EffortChoice | null) => {
    setEffort(next);
    void setChatEffort(active, next).then(() => saved());
  };

  const keepMemory = (on: boolean) => {
    setMemory(on);
    void setChatMemory(active, on).then(() => saved());
  };

  // ---- the memory
  const held = useMemory();
  const { memory } = held;
  const chosenSettings = useSettings();
  const { memory: { learn, model: teacherChoice }, helps } = chosenSettings;
  // an answer isn't there before its report is
  const unanswered = useMemo(() => {
    const running = new Set(reports?.flatMap((r) => (r.state === "running" ? [r.id] : [])));
    const reading = running.size ? (chats ?? []).flatMap((c) => (reportsIn(c.messages).some((id) => running.has(id)) ? [c.id] : [])) : [];
    return reading.length ? new Set([...busy, ...reading]) : busy;
  }, [busy, chats, reports]);
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set()); // answered in this tab
  useEffect(() => {
    if (busy.size) setMine((all) => ([...busy].every((id) => all.has(id)) ? all : new Set([...all, ...busy])));
  }, [busy]);
  const isMine = useCallback((id: string) => setMine((all) => (all.has(id) ? all : new Set([...all, id]))), []);
  const fromChats = useLearning({ memory, on: learn, chats, mine, active, busy: unanswered, teacher: teacherFor, choice: teacherChoice });
  const { along, ...fromNotes } = useAlong({ memory, on: learnsFromOpened(chosenSettings), isLeftOut: (path) => isLeftOut(path, excludedIn(getSettings(), workspace.vaultId)) });
  useReportsAlong(along, workspace.analysis, chats, reports, isMine);
  const learning = fromChats.learning || fromNotes.learning;
  const trouble = fromChats.trouble ?? (fromNotes.trouble && fromNotes.trouble.choice === teacherChoice ? fromNotes.trouble.text : null);
  useNaming({ on: helps.name, chats, mine, busy, onNamed: onSaved });
  const copyState = useCopy(workspace, vault);
  const meaning = useMemo(() => new Meaning(embedBatch, () => (memoryMeaningIsOn(getSettings(), workspace.vaultId) ? engineConfig(getSettings(), workspace.vaultId).embedding : null)), [workspace.vaultId]);
  const remembering = useMemo(() => ({ ...held, learning, trouble, along, meaning }), [held, learning, trouble, along, meaning]);
  const [entry, setEntry] = useState<string | null>(null);
  const [memoryOpen, setMemoryOpen] = useState(false);

  // ---- what is shown
  const [chosen, setMode] = useState<Mode>(before?.draft?.mode ?? getSettings().starts.mode);
  const mode = hasNotes(workspace.engine) ? chosen : "ask"; // there is nothing to go through
  const [draft, setDraft] = useState<Draft | null>(null);
  const [note, setNote] = useState<NoteTarget | null>(null);
  const [chosenTab, setTab] = useState<PanelTab>("sources");
  const [toChoose, setToChoose] = useState<string | null>(null);
  const choosing = toChoose && info.plans.includes(toChoose) ? toChoose : null; // until its reading starts, or another chat is in front
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const tab = chosenTab === "choose" && !choosing ? "sources" : chosenTab;
  const [goTo, setGoTo] = useState<{ key: number; report: string } | null>(null);
  /** A report over the whole window. The sidebar can still be called up. */
  const [asWide, setAsWide] = useState<{ report: string; sidebar: boolean } | null>(null);
  const wideReport = !memoryOpen && asWide && info.reports.includes(asWide.report) && reports?.some((r) => r.id === asWide.report && r.markdown) ? asWide : null;
  const [settings, setSettings] = useState<SettingsSection | null>(props.openAt ?? null);
  const [overlay, setOverlay] = useState<"menu" | "about" | null>(null);
  const agentConfig = useAgentConfig();
  const extra = useMemo(() => buildExtraInstructions(agentConfig), [agentConfig]);

  // ---- side panels
  const [layout, changeLayout] = useLayout();
  const limits = useLimits();
  // each keeps the width it was given, for when the window is larger again
  const [sidebarWidth, panelWidth] = [Math.min(layout.sidebar, limits.sidebar.max), Math.min(layout.panel, limits.panel.max)];
  const wide = useMedia("(min-width: 900px)");
  const roomy = useMedia("(min-width: 1200px)");
  const [drawer, setDrawer] = useState<"sidebar" | "panel" | null>(null);
  const [asked, setAsked] = useState(false); // opened to show something, not as a lasting choice
  const panelOpen = asked || (!wideReport && (layout.panelOpen ?? (roomy && info.sources.length > 0)));
  const showPanel = useCallback(() => (wide ? setAsked(true) : setDrawer("panel")), [wide]);
  const closePanel = () => {
    setDrawer(null);
    setAsked(false);
    setToChoose(null);
    if (wide) changeLayout({ panelOpen: false });
  };
  const showSources = useCallback(() => {
    setTab("sources");
    showPanel();
  }, [showPanel]);

  const reading = useIds(infos, (i) => i.sending === "reading");
  const unused = infos[active]?.started === false && !reading.has(active); // a chat that can't be shown says nothing about itself
  const actions = useMemo<Actions>(() => {
    const show = () => {
      setMemoryOpen(false);
      setAsWide(null);
      setDrawer(null);
      setGoTo(null); // or a chat that is opened again would go back to that report
    };
    /** For a chat that isn't saved yet: the one that was made for this report before, unless the report was edited out of it. */
    const idFor = (report: string) => {
      const before = made.get(report);
      const isGone = before && (chats?.some((c) => c.id === before) || (infos[before] && !infos[before].reports.includes(report)));
      const id = before && !isGone ? before : newChatId();
      made.set(report, id);
      return id;
    };
    const fresh = (asHidden: boolean) => {
      const isOther = hidden.chats.has(active) !== asHidden; // a new chat that is hidden can't become one that isn't
      const left = unused && !isOther ? undefined : [...drafts].find(([id, { fresh }]) => fresh && fresh.hidden === asHidden && id !== active && !reading.has(id));
      if (left) startNew({ id: left[0], filters: left[1].filters, ...left[1].fresh! }); // with what was typed there
      else {
        if (!unused || isOther) startNew(asHidden ? { id: newChatId(), filters: {}, pref: null, effort: null, memory: true, hidden: true } : undefined);
        setDraft({ key: Date.now(), text: "", web: getSettings().starts.web });
      }
      setMode(left?.[1].mode ?? getSettings().starts.mode);
      show();
    };
    const goToReport = (id: string) => {
      const report = reports?.find((r) => r.id === id);
      const has = (c: StoredChat) => reportsIn(c.messages).includes(id);
      const chat = listed.chats?.find(has) ?? chats?.find(has) ?? (report && chatFor(report, idFor(id)));
      if (!chat) return;
      open(chat, drafts.get(chat.id)?.filters);
      setMode(drafts.get(chat.id)?.mode ?? "ask");
      show();
      setGoTo({ key: Date.now(), report: id });
    };
    return {
      newChat: () => fresh(false),
      newHidden: () => fresh(true),
      goThorough: () => {
        setMode("thorough");
        setDraft({ key: Date.now() }); // nothing new in the box, but the caret goes there
        show();
      },
      openChat: (id) => {
        const go = () => {
          const chat = chats?.find((c) => c.id === id);
          if (chat) open(chat, drafts.get(id)?.filters);
          setMode(drafts.get(id)?.mode ?? "ask"); // an edit of a thorough question is still one
          show();
        };
        if (isOut("chat", id)) setAsksFolder({ then: go });
        else go();
      },
      openReport: (id) => {
        const go = () => goToReport(id);
        if (isOut("report", id)) setAsksFolder({ then: go });
        else go();
      },
      readWide: (report) => {
        setMemoryOpen(false);
        setAsWide(report ? { report, sidebar: false } : null);
        setAsked(false);
        setDrawer(null);
      },
      chooseNotes: (message) => {
        setToChoose(message);
        setTab(message ? "choose" : "sources");
        if (!message) return setDrawer(null);
        showPanel();
        announce("The list of notes is open in the side panel");
      },
      openNote: (target) => {
        setNote({ ...target });
        setTab("note");
        showPanel();
        announce(`${target.path} is open in the side panel`);
      },
      openMemory: (id) => {
        setEntry(id ?? null);
        setMemoryOpen(true);
        setSettings(null);
        setDrawer(null);
        setAsked(false);
        announce("Your memory is open");
      },
      draft: (text, opts) => {
        setMode(opts?.mode ?? "ask");
        const limits = opts?.filters;
        if (limits) setFilters(() => cleanFilters(limits));
        setDraft({ key: Date.now(), text, links: opts?.links });
        show();
      },
      attach: (...links) => {
        setDraft({ key: Date.now(), links: links.map((link) => ({ key: keyOf(link), link })) });
        setDrawer(null);
      },
      edit: ({ id, filters: limits, mode: next = "ask", ...question }) => {
        setMode(next);
        setFilters(() => cleanFilters(limits));
        setDraft({ key: Date.now(), replaces: id, ...question });
        show();
      },
      setFilters: (f) => setFilters(() => cleanFilters(f)),
      toggleTag: (tag) =>
        setFilters((f) => cleanFilters({ ...f, tags: f.tags?.includes(tag) ? f.tags.filter((t) => t !== tag) : [...(f.tags ?? []), tag] })),
      openSettings: setSettings,
      openNotes: () => {
        setSettings(null);
        onOpenNotes();
      },
      openAbout: () => {
        setSettings(null);
        setOverlay("about");
      },
    };
  }, [chats, reports, infos, made, open, startNew, setFilters, active, unused, reading, drafts, showPanel, onOpenNotes, listed, hidden, isOut]);

  const leaveHidden = useRef(actions.newChat);
  leaveHidden.current = actions.newChat;
  useEffect(() => {
    if (mustLeave) leaveHidden.current();
  }, [mustLeave]);

  const unsaved = useRef<(() => boolean) | null>(null); // in Settings, which the menu could close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (!unsaved.current?.()) setOverlay((o) => (o === "menu" ? null : "menu"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { removeChat, removeReport } = library;
  const { analysis } = workspace;
  const shownLibrary = useMemo(
    () => ({
      ...library,
      ...listed,
      // a chat that is deleted closes here too. Its reports stay, but nothing more is spent on them unasked
      removeChat: (id: string) => {
        // an open chat knows of a reading that isn't in the list yet
        const has = infos[id]?.reports ?? reportsIn(chats?.find((c) => c.id === id)?.messages ?? []);
        const chat = chats?.find((c) => c.id === id);
        // those of a hidden chat go with it, or they would turn up in the list
        if (hidden.chats.has(id)) for (const r of onlyIn(id, [...new Set([...has, ...(chat?.hides ?? [])])], chats)) void removeReport(r).catch(() => {});
        else for (const r of onlyIn(id, has, chats)) void analysis.pause(r).catch(() => {}); // also one that is only about to go on
        drafts.delete(id);
        drop(id);
        memory?.forgetChats([id]);
        return removeChat(id);
      },
    }),
    [library, listed, hidden, infos, chats, analysis, drafts, drop, removeChat, removeReport, memory],
  );
  const { hideChat } = library;
  const hide = (id: string, isHidden: boolean) => {
    void hideChat(id, isHidden);
    if (isHidden) setMoved(Date.now());
    announce(isHidden ? "Moved to the hidden chats" : "It is in all chats again");
  };
  const folder: HiddenFolder | null = held.safe && {
    isOpen: folderOpen,
    chats: chats?.filter((c) => hidden.chats.has(c.id)) ?? [],
    reports: reports?.filter((r) => hidden.reports.has(r.id)) ?? [],
    onOpen: () => setAsksFolder({}),
    onClose: () => setFolderOpen(false),
    onNew: actions.newHidden,
    onHide: hide,
    moved,
  };
  const [inView, setInView] = useState<readonly string[]>([]);
  const onScreen = useCallback((report: string, is: boolean) => setInView((all) => (all.includes(report) === is ? all : is ? [...all, report] : all.filter((id) => id !== report))), []);
  const news = useReportNews(folderOpen ? reports : listed.reports, wideReport ? [wideReport.report] : info.reports.filter((id) => inView.includes(id)));
  const sidebarOpen = wideReport ? wideReport.sidebar : layout.sidebarOpen;
  const toggleSidebar = () => (wideReport ? setAsWide({ ...wideReport, sidebar: !wideReport.sidebar }) : changeLayout({ sidebarOpen: !layout.sidebarOpen }));
  const sidebarShown = wide ? sidebarOpen : drawer === "sidebar";
  const panelShown = wide ? panelOpen : drawer === "panel";
  const isListed = panelShown && tab === "choose";
  const stage = useMemo(() => ({ reports, choosing, slot, isListed, removeReport: (id: string) => void removeReport(id), onScreen }), [reports, choosing, slot, isListed, removeReport, onScreen]);

  const commands: Command[] = [
    { label: "New chat", icon: "plus", run: actions.newChat },
    ...(hasNotes(workspace.engine) ? [{ label: "Ask in Thorough", icon: "report", hint: "Reads every chosen note in full, and writes a report", run: actions.goThorough } as Command] : []),
    ...(folder ? [folderOpen ? ({ label: "Close hidden chats", icon: "hide", run: folder.onClose } as Command) : ({ label: "Open hidden chats", icon: "hide", hint: "Asks for your passphrase first", run: folder.onOpen } as Command)] : []),
    ...(folder && listed.chats?.some((c) => c.id === active) ? [{ label: "Hide this chat", icon: "hide", hint: "Moves it to the folder at the end of the list", run: () => hide(active, true) } as Command] : []),
    { label: "Clear filters", icon: "filter", hint: "Search the whole vault", run: () => setFilters(() => ({})) },
    { label: "Check for changed notes", icon: "retry", run: sync },
    ...(wide && !wideReport ? [{ label: layout.sidebarOpen ? "Hide sidebar" : "Show sidebar", icon: "sidebar", run: () => changeLayout({ sidebarOpen: !layout.sidebarOpen }) } as Command] : []),
    { label: "Open memory", icon: "memory", hint: "What askvault has learned so far, as a graph", run: () => actions.openMemory() },
    { label: "Show sources", icon: "stack", hint: "Notes behind the answer", run: showSources },
    { label: "Export or import chats and reports", icon: "download", run: () => setSettings("storage") },
    { label: "About askvault", icon: "info", run: actions.openAbout },
    { label: "Open other notes", icon: "folder", hint: "A folder, a saved copy, or none", run: actions.openNotes },
    ...(held.safe?.state.is === "open" ? [{ label: "Lock askvault", icon: "lock", hint: "Until your passphrase opens it again", run: () => void held.safe?.close() } as Command] : []),
    { label: "Account and signing out", icon: "user", run: () => setSettings("account") },
  ];

  const sidebar = <Sidebar library={shownLibrary} activeChat={active} activeReports={info.reports} busy={busy} filters={filters} entry={memoryOpen ? entry : null} folder={folder} />;
  const panel = <SidePanel tab={tab} onTab={setTab} choosing={choosing !== null} onSlot={setSlot} sources={info.sources} busy={info.busy} note={note} onClose={closePanel} />;
  /** The stored copy has everything the damaged view had, so trying again never starts from less. */
  const retryChat = async (id: string, retry: () => void) => {
    const chat = await getChat(id).catch(() => null);
    if (chat) load(chat);
    retry();
  };
  const notSent = sessions.find((s) => s.id !== active && infos[s.id]?.sending === "failed" && !isOut("chat", s.id));

  return (
    <WorkspaceContext.Provider value={workspace}>
      <HiddenContext.Provider value={hiddenState}>
      <MemoryContext.Provider value={remembering}>
      <CopyContext.Provider value={copyState}>
      <VaultContext.Provider value={vault}>
        <NoteIndexContext.Provider value={noteIndex}>
          <ActionsContext.Provider value={actions}>
          <ThoroughContext.Provider value={stage}>
            <div className="app">
              <ConstellationField active={info.busy} density={0.6} quiet={info.started} />
              <TopBar
                info={info}
                pref={chatPref}
                onPref={chooseForChat}
                chat={{
                  own: own !== null,
                  shared: pref,
                  onFollow: () => chooseForChat(pref),
                  onShare: () => {
                    onPref(chatPref);
                    setPref(null);
                    void setChatModel(active, null).then(() => saved());
                  },
                }}
                effort={
                  mode === "ask"
                    ? {
                        model,
                        own: ownEffort,
                        shared: sharedEffort,
                        onChange: chooseEffort,
                        onShare: () => {
                          saveSettings({ effort: ownEffort ?? sharedEffort });
                          chooseEffort(null);
                        },
                      }
                    : null // Thorough leaves it to the model
                }
                sidebarOpen={sidebarShown}
                onSidebar={() => (wide ? toggleSidebar() : setDrawer("sidebar"))}
                panelOpen={panelShown}
                onPanel={() => (panelShown ? closePanel() : wideReport ? showPanel() : wide ? changeLayout({ panelOpen: true }) : setDrawer("panel"))}
                onMenu={() => setOverlay("menu")}
              />
              <div className="columns">
                {wide && sidebarOpen && (
                  <>
                    <aside className="sidebar" aria-label="Chats, reports and notes" style={{ width: sidebarWidth }}>
                      {sidebar}
                    </aside>
                    <Resizer label="Sidebar width" side="left" value={sidebarWidth} {...limits.sidebar} onChange={(w) => changeLayout({ sidebar: w })} />
                  </>
                )}
                <main className="centre">
                  {props.onFolder && <RefreshCard onFolder={props.onFolder} />}
                  {memoryOpen && (
                    <ErrorBoundary fallback={(error, retry) => <Broken what="memory" error={error} onRetry={retry} />}>
                      <div className="view">
                        <MemoryView chosen={entry} onChoose={setEntry} onClose={() => setMemoryOpen(false)} onLearnNotes={hasNotes(workspace.engine) ? () => setSettings("memory") : null} />
                      </div>
                    </ErrorBoundary>
                  )}
                  {sessions.map((s) => (
                    <ErrorBoundary
                      key={s.key}
                      fallback={(error, retry) => (
                        <div className="view" hidden={s.id !== active}>
                          <Broken what="chat" error={error} onRetry={() => void retryChat(s.id, retry)} onDelete={() => void shownLibrary.removeChat(s.id)} />
                        </div>
                      )}
                    >
                      <ChatView
                        id={s.id}
                        hidden={s.id !== active || memoryOpen || mustLeave}
                        outOfSight={hidden.chats.has(s.id)}
                        initialMessages={s.messages}
                        initialEvents={s.events}
                        stored={s.stored}
                        again={s.again}
                        pref={s.pref ?? pref}
                        own={s.pref}
                        effort={s.effort}
                        remembers={s.memory}
                        onRemembers={keepMemory}
                        onPref={s.pref === null ? onPref : chooseForChat}
                        extra={extra}
                        mode={mode}
                        onMode={setMode}
                        filters={s.filters}
                        draft={s.id === active ? draft : null}
                        drafts={drafts}
                        note={panelShown && tab === "note" ? (note?.path ?? null) : null}
                        chats={chats ?? []}
                        listed={listed}
                        goTo={s.id === active ? goTo : null}
                        wide={s.id === active ? (wideReport?.report ?? null) : null}
                        notice={
                          <>
                            {news && <ReportNotice report={news.report} here={info.reports.includes(news.report.id)} onDismiss={news.dismiss} />}
                            {notSent && (
                              <NotSentNotice
                                title={chats?.find((c) => c.id === notSent.id)?.title}
                                onOpen={() => {
                                  toFront(notSent.id);
                                  setGoTo(null);
                                  setMode(drafts.get(notSent.id)?.mode ?? "ask");
                                }}
                              />
                            )}
                            <LockedNotice />
                            <LeftOutNotice />
                            <EngineNotice onAllow={props.onAllow} />
                            <SaveNotice />
                            <NotesNotice onOpenNotes={actions.openNotes} />
                          </>
                        }
                        onSaved={onSaved}
                        onInfo={onInfo}
                        onShowSources={showSources}
                      />
                    </ErrorBoundary>
                  ))}
                </main>
                {wide && panelOpen && (
                  <>
                    <Resizer label="Side panel width" side="right" value={panelWidth} {...limits.panel} onChange={(w) => changeLayout({ panel: w })} />
                    <aside className={`side-panel ${tab === "choose" ? "choosing" : ""}`} aria-label="Sources and notes" style={{ width: panelWidth }}>
                      {panel}
                    </aside>
                  </>
                )}
              </div>
              {!wide && drawer && (
                <Drawer side={drawer === "sidebar" ? "left" : "right"} label={drawer === "sidebar" ? "Chats, reports and notes" : "Sources and notes"} onClose={drawer === "sidebar" ? () => setDrawer(null) : closePanel}>
                  {drawer === "sidebar" ? sidebar : panel}
                </Drawer>
              )}
              {overlay === "menu" && (
                <ErrorBoundary
                  fallback={(error, retry) => (
                    <Dialog label="Search and commands" onClose={() => setOverlay(null)}>
                      <Broken what="menu" error={error} onRetry={retry} />
                    </Dialog>
                  )}
                >
                  <CommandMenu library={shownLibrary} commands={commands} onClose={() => setOverlay(null)} />
                </ErrorBoundary>
              )}
              {asksFolder && (
                <OpenHidden
                  onClose={() => setAsksFolder(null)}
                  onOpen={() => {
                    setAsksFolder(null);
                    setFolderOpen(true);
                    if (asksFolder.then) asksFolder.then();
                    else if (!wide) setDrawer("sidebar");
                    else if (!sidebarShown) toggleSidebar();
                  }}
                />
              )}
              {overlay === "about" && <AboutPanel onClose={() => setOverlay(null)} />}
              {settings && (
                <SettingsPanel
                  section={settings}
                  unsaved={unsaved}
                  onClose={() => setSettings(null)}
                  onKey={sync}
                  modelPref={pref}
                  chatPref={chatPref}
                  onModel={onPref}
                  onAllow={props.onAllow}
                  usage={info.usage}
                  onSaved={() => saved()}
                />
              )}
            </div>
            <LiveRegion />
          </ThoroughContext.Provider>
          </ActionsContext.Provider>
        </NoteIndexContext.Provider>
      </VaultContext.Provider>
      </CopyContext.Provider>
      </MemoryContext.Provider>
      </HiddenContext.Provider>
    </WorkspaceContext.Provider>
  );
}

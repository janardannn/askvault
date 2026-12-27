"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cleanFilters } from "@/app/lib/filters";
import { buildNoteIndex } from "@/app/lib/note-index";
import type { Scope } from "@/lib/analysis/types";
import { keyOf } from "@/lib/attach/links";
import { buildExtraInstructions, useAgentConfig } from "@/lib/agent-config";
import { resolveModel } from "@/lib/catalog";
import { getChat, setChatEffort, setChatModel } from "@/lib/chats";
import type { Secrets } from "@/lib/secrets";
import type { EffortChoice } from "@/lib/effort";
import { saveSettings, useSettings } from "@/lib/settings";
import { ActionsContext, type Actions, type Mode, type NoteTarget, type SettingsSection } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useCatalog } from "@/lib/use-catalog";
import { LIMITS, useLayout, useMedia } from "@/lib/use-layout";
import { useLibrary } from "@/lib/use-library";
import { useSessions } from "@/lib/use-sessions";
import { useVaultView, VaultContext } from "@/lib/use-vault";
import { WorkspaceContext } from "@/lib/use-workspace";
import type { Workspace } from "@/lib/workspace";
import { AboutPanel } from "../AboutPanel";
import { ChatView, emptyInfo, type ChatInfo, type KeptDraft } from "../chat/ChatView";
import type { Draft } from "../chat/Composer";
import { NoteIndexContext } from "../chat/NoteLinks";
import { ConstellationField } from "../ConstellationField";
import { SettingsPanel } from "../settings/SettingsPanel";
import { ReportView } from "../thorough/ReportView";
import { ReviewView } from "../thorough/ReviewView";
import { Empty, Loading } from "../ui/controls";
import { Dialog } from "../ui/Dialog";
import { Broken, ErrorBoundary } from "../ui/ErrorBoundary";
import { Resizer } from "../ui/Resizer";
import { Blocked } from "./Blocked";
import { CommandMenu, type Command } from "./CommandMenu";
import { Drawer } from "./Drawer";
import { EngineNotice } from "./EngineNotice";
import { LeftOutNotice } from "./LeftOutNotice";
import { LiveRegion } from "./LiveRegion";
import { NotSentNotice } from "./NotSentNotice";
import { SidePanel, type PanelTab } from "./SidePanel";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

type View = { kind: "chat" } | { kind: "report"; id: string } | { kind: "review"; question: string; scope: Scope };

/** The chats this is true for. The same set for as long as they are the same. */
function useIds(infos: Record<string, ChatInfo>, is: (info: ChatInfo) => boolean): ReadonlySet<string> {
  const ids = Object.keys(infos).filter((id) => is(infos[id])).join();
  return useMemo(() => new Set(ids ? ids.split(",") : []), [ids]);
}

export interface ShellProps {
  workspace: Workspace;
  vaultLabel: string;
  secrets: Secrets;
  onSecrets: (s: Secrets) => void;
  pref: string;
  onPref: (model: string) => void;
  onLock: () => void;
  /** Asks Chrome for the folder again, if it has withdrawn permission. */
  onAllow: () => Promise<boolean>;
  onChangeVault: () => Promise<void>;
  onRemoveKey: () => void;
  onRemoveAll: () => Promise<void>;
}

export function Shell(props: ShellProps) {
  const { workspace, vaultLabel, secrets, pref, onPref } = props;
  useCatalog(); // the model in use can change while the app is open
  const vault = useVaultView(workspace, vaultLabel, secrets.openrouter);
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
  const { sessions, active, startNew, open, toFront, reload, follow, drop, setFilters, setPref, setEffort } = useSessions(useIds(infos, (i) => i.busy || i.sending !== null));
  const drafts = useRef(new Map<string, KeptDraft>()).current;
  const { filters, pref: own, effort: ownEffort } = sessions.find((s) => s.id === active)!;
  const { effort: sharedEffort } = useSettings();
  const chatPref = own ?? pref;
  const model = resolveModel(chatPref);
  const info = infos[active] ?? emptyInfo(model);
  const library = useLibrary(workspace, (chat, said) => {
    const shown = infos[chat.id];
    if (shown && said && !shown.busy && shown.sending !== "reading" && shown.lastId !== (chat.messages.at(-1)?.id ?? null)) reload(chat);
    else if (shown) follow(chat);
  });
  const { chats, reports, saved } = library;
  const onSaved = useCallback(() => void saved(), [saved]);

  /** Changes the chat in front alone. The model for all chats isn't a choice of its own, so choosing it means following it. */
  const chooseForChat = (id: string) => {
    const next = id === pref ? null : id;
    setPref(next);
    void setChatModel(active, next).then(saved);
  };

  const chooseEffort = (next: EffortChoice | null) => {
    setEffort(next);
    void setChatEffort(active, next).then(saved);
  };

  // ---- what is shown
  const [view, setView] = useState<View>({ kind: "chat" });
  const [mode, setMode] = useState<Mode>("ask");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [note, setNote] = useState<NoteTarget | null>(null);
  const [tab, setTab] = useState<PanelTab>("sources");
  const [settings, setSettings] = useState<SettingsSection | null>(null);
  const [overlay, setOverlay] = useState<"menu" | "about" | null>(null);
  const agentConfig = useAgentConfig();
  const extra = useMemo(() => buildExtraInstructions(agentConfig), [agentConfig]);

  // ---- side panels
  const [layout, changeLayout] = useLayout();
  const wide = useMedia("(min-width: 900px)");
  const roomy = useMedia("(min-width: 1200px)");
  const [drawer, setDrawer] = useState<"sidebar" | "panel" | null>(null);
  const [asked, setAsked] = useState(false); // opened to show something, not as a lasting choice
  const panelOpen = asked || (layout.panelOpen ?? (roomy && view.kind === "chat" && info.sources.length > 0));
  const showPanel = useCallback(() => (wide ? setAsked(true) : setDrawer("panel")), [wide]);
  const closePanel = () => {
    setDrawer(null);
    setAsked(false);
    if (wide) changeLayout({ panelOpen: false });
  };
  const showSources = useCallback(() => {
    setTab("sources");
    showPanel();
  }, [showPanel]);

  const reading = useIds(infos, (i) => i.sending === "reading");
  const unused = infos[active]?.started === false && !reading.has(active); // a chat that can't be shown says nothing about itself
  const actions = useMemo<Actions>(() => {
    const show = (next: View) => {
      setView(next);
      setDrawer(null);
    };
    const fresh = (next: Mode) => {
      const left = unused ? undefined : [...drafts].find(([id, { fresh }]) => fresh && id !== active && !reading.has(id));
      if (left) startNew({ id: left[0], filters: left[1].filters, ...left[1].fresh! }); // with what was typed there
      else {
        if (!unused) startNew();
        setDraft({ key: Date.now(), text: "" });
      }
      setMode(next);
      show({ kind: "chat" });
    };
    return {
      newChat: () => fresh("ask"),
      newAnalysis: () => fresh("thorough"),
      openChat: (id) => {
        const chat = chats?.find((c) => c.id === id);
        if (chat) open(chat, drafts.get(id)?.filters);
        setMode("ask");
        show({ kind: "chat" });
      },
      openReport: (id) => show({ kind: "report", id }),
      openNote: (target) => {
        setNote({ ...target });
        setTab("note");
        showPanel();
        announce(`${target.path} is open in the side panel`);
      },
      draft: (text, opts) => {
        setMode(opts?.mode ?? "ask");
        const limits = opts?.filters;
        if (limits) setFilters(() => cleanFilters(limits));
        setDraft({ key: Date.now(), text, links: opts?.links });
        show({ kind: "chat" });
      },
      attach: (...links) => {
        setDraft({ key: Date.now(), links: links.map((link) => ({ key: keyOf(link), link })) });
        show({ kind: "chat" });
      },
      edit: ({ id, filters: limits, ...question }) => {
        setMode("ask");
        setFilters(() => cleanFilters(limits));
        setDraft({ key: Date.now(), replaces: id, ...question });
        show({ kind: "chat" });
      },
      review: (question, scope) => show({ kind: "review", question, scope }),
      setFilters: (f) => setFilters(() => cleanFilters(f)),
      toggleTag: (tag) =>
        setFilters((f) => cleanFilters({ ...f, tags: f.tags?.includes(tag) ? f.tags.filter((t) => t !== tag) : [...(f.tags ?? []), tag] })),
      openSettings: setSettings,
      openAbout: () => {
        setSettings(null);
        setOverlay("about");
      },
    };
  }, [chats, open, startNew, setFilters, active, unused, reading, drafts, showPanel]);

  const blocked = status?.state === "blocked";
  const unsaved = useRef<(() => boolean) | null>(null); // in Settings, which the menu could close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (!blocked && !unsaved.current?.()) setOverlay((o) => (o === "menu" ? null : "menu"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [blocked]);

  // a chat or report that is deleted closes here too
  const report = view.kind === "report" ? reports?.find((r) => r.id === view.id) : undefined;
  const removeChat = library.removeChat;
  const shownLibrary = useMemo(
    () => ({ ...library, removeChat: (id: string) => (drafts.delete(id), drop(id), removeChat(id)) }),
    [library, drafts, drop, removeChat],
  );

  const commands: Command[] = [
    { label: "New chat", icon: "plus", run: actions.newChat },
    { label: "New analysis", icon: "report", hint: "Read every chosen note", run: actions.newAnalysis },
    { label: "Clear filters", icon: "filter", hint: "Search the whole vault", run: () => setFilters(() => ({})) },
    { label: "Check for changed notes", icon: "retry", run: sync },
    ...(wide ? [{ label: layout.sidebarOpen ? "Hide sidebar" : "Show sidebar", icon: "sidebar", run: () => changeLayout({ sidebarOpen: !layout.sidebarOpen }) } as Command] : []),
    { label: "Show sources", icon: "stack", hint: "Notes behind the answer", run: showSources },
    { label: "Export or import chats", icon: "download", run: () => setSettings("storage") },
    { label: "About askvault", icon: "info", run: actions.openAbout },
    { label: "Lock", icon: "lock", run: props.onLock },
  ];

  const sidebar = <Sidebar library={shownLibrary} activeChat={view.kind === "chat" ? active : null} frontChat={active} activeReport={report?.id ?? null} busy={busy} filters={filters} />;
  const panel = <SidePanel tab={tab} onTab={setTab} sources={info.sources} busy={info.busy} note={note} onClose={closePanel} />;
  /** The stored copy has everything the damaged view had, so trying again never starts from less. */
  const retryChat = async (id: string, retry: () => void) => {
    const chat = await getChat(id).catch(() => null);
    if (chat) reload(chat);
    retry();
  };
  const sidebarShown = wide ? layout.sidebarOpen : drawer === "sidebar";
  const panelShown = wide ? panelOpen : drawer === "panel";
  const notSent = sessions.find((s) => s.id !== active && infos[s.id]?.sending === "failed");

  return (
    <WorkspaceContext.Provider value={workspace}>
      <VaultContext.Provider value={vault}>
        <NoteIndexContext.Provider value={noteIndex}>
          <ActionsContext.Provider value={actions}>
            <div className="app" inert={blocked}>
              <ConstellationField active={info.busy} density={0.6} quiet={info.started || view.kind !== "chat"} />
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
                    void setChatModel(active, null).then(saved);
                  },
                }}
                effort={
                  view.kind === "chat" && mode === "ask"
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
                onSidebar={() => (wide ? changeLayout({ sidebarOpen: !layout.sidebarOpen }) : setDrawer("sidebar"))}
                panelOpen={panelShown}
                onPanel={() => (panelShown ? closePanel() : wide ? changeLayout({ panelOpen: true }) : setDrawer("panel"))}
                onMenu={() => setOverlay("menu")}
                onLock={props.onLock}
              />
              <div className="columns">
                {wide && layout.sidebarOpen && (
                  <>
                    <aside className="sidebar" aria-label="Chats, reports and notes" style={{ width: layout.sidebar }}>
                      {sidebar}
                    </aside>
                    <Resizer label="Sidebar width" side="left" value={layout.sidebar} {...LIMITS.sidebar} onChange={(w) => changeLayout({ sidebar: w })} />
                  </>
                )}
                <main className="centre">
                  {sessions.map((s) => (
                    <ErrorBoundary
                      key={s.key}
                      fallback={(error, retry) => (
                        <div className="view" hidden={view.kind !== "chat" || s.id !== active}>
                          <Broken what="chat" error={error} onRetry={() => void retryChat(s.id, retry)} onDelete={() => void shownLibrary.removeChat(s.id)} />
                        </div>
                      )}
                    >
                      <ChatView
                        id={s.id}
                        hidden={view.kind !== "chat" || s.id !== active}
                        initialMessages={s.messages}
                        initialEvents={s.events}
                        apiKey={secrets.openrouter}
                        pref={s.pref ?? pref}
                        own={s.pref}
                        effort={s.effort}
                        onPref={s.pref === null ? onPref : chooseForChat}
                        extra={extra}
                        mode={mode}
                        onMode={setMode}
                        filters={s.filters}
                        draft={s.id === active ? draft : null}
                        drafts={drafts}
                        note={panelShown && tab === "note" ? (note?.path ?? null) : null}
                        chats={chats ?? []}
                        reports={reports ?? []}
                        notice={
                          <>
                            {notSent && (
                              <NotSentNotice
                                title={chats?.find((c) => c.id === notSent.id)?.title}
                                onOpen={() => {
                                  toFront(notSent.id);
                                  setMode("ask");
                                }}
                              />
                            )}
                            <LeftOutNotice />
                            <EngineNotice onAllow={props.onAllow} onChangeVault={props.onChangeVault} />
                          </>
                        }
                        onSaved={onSaved}
                        onInfo={onInfo}
                        onShowSources={showSources}
                      />
                    </ErrorBoundary>
                  ))}
                  {view.kind === "review" && (
                    <ReviewView question={view.question} scope={view.scope} model={model} onBack={() => setView({ kind: "chat" })} />
                  )}
                  {view.kind === "report" &&
                    (report ? (
                      <ErrorBoundary
                        key={report.id}
                        watch={report}
                        fallback={(error, retry) => (
                          <div className="view">
                            <Broken
                              what="report"
                              error={error}
                              onRetry={retry}
                              onDelete={() => {
                                void library.removeReport(report.id);
                                actions.newAnalysis();
                              }}
                            />
                          </div>
                        )}
                      >
                        <ReportView report={report} library={library} />
                      </ErrorBoundary>
                    ) : reports ? (
                      <Empty title="This report is gone">It was deleted, here or on another device.</Empty>
                    ) : (
                      <Loading label="Opening the report" />
                    ))}
                </main>
                {wide && panelOpen && (
                  <>
                    <Resizer label="Side panel width" side="right" value={layout.panel} {...LIMITS.panel} onChange={(w) => changeLayout({ panel: w })} />
                    <aside className="side-panel" aria-label="Sources and notes" style={{ width: layout.panel }}>
                      {panel}
                    </aside>
                  </>
                )}
              </div>
              {!wide && drawer && (
                <Drawer side={drawer === "sidebar" ? "left" : "right"} label={drawer === "sidebar" ? "Chats, reports and notes" : "Sources and notes"} onClose={() => setDrawer(null)}>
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
                  <CommandMenu library={library} commands={commands} onClose={() => setOverlay(null)} />
                </ErrorBoundary>
              )}
              {overlay === "about" && <AboutPanel onClose={() => setOverlay(null)} />}
              {settings && (
                <SettingsPanel
                  section={settings}
                  unsaved={unsaved}
                  onClose={() => setSettings(null)}
                  secrets={secrets}
                  onSecrets={props.onSecrets}
                  modelPref={pref}
                  chatPref={chatPref}
                  onModel={onPref}
                  onAllow={props.onAllow}
                  onChangeVault={props.onChangeVault}
                  usage={info.usage}
                  onSaved={saved}
                  onRemoveKey={props.onRemoveKey}
                  onRemoveAll={props.onRemoveAll}
                />
              )}
            </div>
            {blocked && <Blocked onLock={props.onLock} />}
            <LiveRegion />
          </ActionsContext.Provider>
        </NoteIndexContext.Provider>
      </VaultContext.Provider>
    </WorkspaceContext.Provider>
  );
}

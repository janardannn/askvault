"use client";

import { useDeferredValue, useState } from "react";
import { findChats, findNotes, findReports, useInNotes } from "@/app/lib/find";
import { ago, count } from "@/app/lib/format";
import type { Report } from "@/lib/analysis/types";
import type { StoredChat } from "@/lib/chats";
import { hasNotes } from "@/lib/engine/none";
import type { Filters } from "@/lib/engine/protocol";
import { reportsIn } from "@/lib/thorough";
import { useActions } from "@/lib/use-actions";
import type { Library } from "@/lib/use-library";
import { useGraph, useMemory } from "@/lib/use-memory";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { Found } from "../chat/ToolSteps";
import { MemoryTree } from "../memory/MemoryTree";
import { Closed, HowItLearns, Trouble } from "../memory/MemoryView";
import { readCount, ReportState } from "../thorough/ReportState";
import { ConfirmButton, Empty, Loading } from "../ui/controls";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { Icon } from "../ui/Icon";
import { Tabs } from "../ui/Tabs";
import { LibraryRow } from "./LibraryRow";
import { NoteBrowser, NoteRow } from "./NoteBrowser";
import { FolderHead, FolderRow, type HiddenFolder } from "./HiddenChats";
import { useAdd } from "./use-add";

type Section = "chats" | "reports" | "notes" | "memory";

export interface SidebarProps {
  library: Library;
  activeChat: string | null;
  /** The reports in the chat in front. */
  activeReports: string[];
  /** Chats that are still being answered. */
  busy: ReadonlySet<string>;
  filters: Filters;
  /** The entry of the memory that is shown. */
  entry: string | null;
  /** The chats that are kept out of sight. Null where there is no passphrase to open them with. */
  folder: HiddenFolder | null;
}

/** The vault something is about, when it isn't the one that is open. Nothing for what was asked without notes. */
const where = ({ vaultLabel }: { vaultLabel: string }, open: string) => (vaultLabel && vaultLabel !== open ? `, ${vaultLabel}` : "");

export function Sidebar(props: SidebarProps) {
  const { library } = props;
  const { newChat } = useActions();
  const { notes } = useVault();
  const { safe } = useMemory();
  const [section, setSection] = useState<Section>("chats");
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const folderOpen = !!props.folder?.isOpen;
  const [wasOpen, setWasOpen] = useState(folderOpen);
  if (folderOpen !== wasOpen) {
    setWasOpen(folderOpen);
    setQuery(""); // what was looked for could have been in it
    if (folderOpen) setSection("chats");
  }

  return (
    <div className="sidebar-inner">
      <div className="side-new">
        <button type="button" className="primary-sm" onClick={newChat}>
          <Icon name="plus" size={15} />
          New chat
        </button>
      </div>
      <div className="side-search">
        <Icon name="search" size={15} />
        <input
          type="search"
          className="field"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query) return;
            e.stopPropagation();
            setQuery("");
          }}
          placeholder="Search chats, reports, notes"
          aria-label="Search chats, reports and notes"
        />
      </div>
      {q ? (
        <Results {...props} library={props.folder?.isOpen ? { ...library, chats: [...props.folder.chats, ...(library.chats ?? [])], reports: [...props.folder.reports, ...(library.reports ?? [])] } : library} query={q} />
      ) : (
        <>
          <Tabs
            label="Library"
            controls="library"
            value={section}
            onChange={setSection}
            tabs={[
              { id: "chats", label: "Chats", count: library.chats?.length },
              { id: "reports", label: "Reports", count: library.reports?.length },
              { id: "notes", label: "Notes", count: notes?.length },
              ...(safe ? [{ id: "memory" as const, label: "Memory", count: null }] : []),
            ]}
          />
          <div className="side-scroll" id="library" role="tabpanel" aria-label={section}>
            {section === "chats" && (props.folder?.isOpen ? <HiddenChats {...props} folder={props.folder} /> : <Chats {...props} />)}
            {section === "reports" && <Reports {...props} />}
            {section === "notes" && <NoteBrowser filters={props.filters} />}
            {section === "memory" && <Remembered entry={props.entry} />}
          </div>
        </>
      )}
    </div>
  );
}

function Remembered({ entry }: { entry: string | null }) {
  const { memory, problem } = useMemory();
  const { openMemory } = useActions();
  const graph = useGraph();
  if (!memory) return <Closed problem={problem} />;
  return (
    <>
      <button type="button" className="ghost-sm side-wide" onClick={() => openMemory()}>
        <Icon name="memory" size={15} />
        Show as a graph
      </button>
      <Trouble />
      {Object.keys(graph.nodes).length ? (
        <MemoryTree graph={graph} chosen={entry} onChoose={openMemory} />
      ) : (
        <div className="empty">
          <strong>Nothing remembered yet</strong>
          <HowItLearns />
        </div>
      )}
    </>
  );
}

/** One damaged item is shown as such, and can still be deleted. */
function RowBoundary({ kind, item, onRemove, children }: { kind: "chat" | "report"; item: unknown; onRemove: () => void; children: React.ReactNode }) {
  return (
    <ErrorBoundary
      watch={item}
      fallback={() => (
        <li className="lib-row">
          <span className="lib-open">
            <Icon name="warning" size={15} />
            <span className="lib-text">
              <span className="lib-title">This {kind} can’t be shown</span>
            </span>
          </span>
          <span className="lib-actions">
            <ConfirmButton className="icon-btn" label={`Delete ${kind} that can’t be shown`} confirm="Delete?" onConfirm={onRemove}>
              <Icon name="trash" size={14} />
            </ConfirmButton>
          </span>
        </li>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}

function ChatRow({ chat, library, activeChat, busy, folder }: SidebarProps & { chat: StoredChat }) {
  const { openChat } = useActions();
  const add = useAdd();
  const { label } = useVault();
  const remove = () => void library.removeChat(chat.id);
  const has = reportsIn(chat.messages);
  const isHidden = !!folder?.chats.some((c) => c.id === chat.id);
  const reading = (isHidden ? folder!.reports : library.reports)?.find((r) => r.state === "running" && has.includes(r.id));
  return (
    <RowBoundary kind="chat" item={chat} onRemove={remove}>
      <LibraryRow
        kind="chat"
        icon="chat"
        title={chat.title}
        meta={busy.has(chat.id) ? "Answering" : reading ? `Reading ${count(readCount(reading))} of ${count(reading.notes.length)}` : `${ago(chat.updatedAt)}${where(chat, label)}`}
        active={chat.id === activeChat}
        pinned={chat.pinned}
        onOpen={() => openChat(chat.id)}
        onRename={(t) => void library.renameChat(chat.id, t)}
        onPin={() => void library.pinChat(chat.id, !chat.pinned)}
        onUse={chat.id === activeChat ? undefined : () => add({ kind: "chat", id: chat.id, title: chat.title }, chat.title)}
        onHide={folder && (() => folder.onHide(chat.id, !isHidden)) || undefined}
        isHidden={isHidden}
        confirm={isHidden && has.length ? "Delete with its report?" : undefined}
        onRemove={remove}
      />
    </RowBoundary>
  );
}

function ReportRow({ report, library, activeReports }: SidebarProps & { report: Report }) {
  const { openReport } = useActions();
  const add = useAdd();
  const { label } = useVault();
  const remove = () => void library.removeReport(report.id);
  return (
    <RowBoundary kind="report" item={report} onRemove={remove}>
      <LibraryRow
        kind="report"
        icon="report"
        title={report.title}
        meta={
          <>
            <ReportState report={report} /> {ago(report.createdAt)}
            {where(report, label)}
          </>
        }
        active={activeReports.includes(report.id)}
        onOpen={() => openReport(report.id)}
        onRename={(t) => void library.renameReport(report.id, t)}
        onUse={report.markdown ? () => add({ kind: "report", id: report.id, title: report.title }, report.title) : undefined}
        onRemove={remove}
      />
    </RowBoundary>
  );
}

function Chats(props: SidebarProps) {
  const { chats } = props.library;
  if (!chats) return <Loading label="Loading chats" />;
  const hidden = props.folder && <FolderRow moved={props.folder.moved} onOpen={props.folder.onOpen} />;
  if (!chats.length)
    return (
      <>
        <Empty title="No chats yet">Ask something below and it will be kept here.</Empty>
        {hidden}
      </>
    );
  const midnight = new Date().setHours(0, 0, 0, 0);
  const groups = [
    { title: "Pinned", list: chats.filter((c) => c.pinned) },
    { title: "Today", list: chats.filter((c) => !c.pinned && c.updatedAt >= midnight) },
    { title: "Earlier", list: chats.filter((c) => !c.pinned && c.updatedAt < midnight) },
  ];
  return (
    <>
      {groups
        .filter((g) => g.list.length)
        .map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h3 className="side-head">
              {g.title} <span className="count">{count(g.list.length)}</span>
            </h3>
            <ul>
              {g.list.map((c) => (
                <ChatRow key={c.id} {...props} chat={c} />
              ))}
            </ul>
          </section>
        ))}
      {hidden}
    </>
  );
}

function HiddenChats({ folder, ...props }: SidebarProps & { folder: HiddenFolder }) {
  const sorted = [...folder.chats].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
  return (
    <section aria-label="Hidden chats">
      <FolderHead onClose={folder.onClose} onNew={folder.onNew} />
      {sorted.length ? (
        <ul>
          {sorted.map((c) => (
            <ChatRow key={c.id} {...props} folder={folder} chat={c} />
          ))}
        </ul>
      ) : (
        <Empty title="Nothing hidden yet">Point at a chat in the list and press the crossed-out eye, or start a hidden one with the plus above.</Empty>
      )}
      <p className="side-note">Lists, search and reports leave these out, and the memory learns nothing new from them. They are saved in your database like your other chats.</p>
    </section>
  );
}

function Reports(props: SidebarProps) {
  const { goThorough, openNotes } = useActions();
  const { engine } = useWorkspace();
  const { reports } = props.library;
  if (!reports) return <Loading label="Loading reports" />;
  if (!reports.length)
    return (
      <Empty title="No reports yet">
        In Thorough, every note you choose is read in full, and the answer is a report with checked quotes.{" "}
        {hasNotes(engine) ? (
          <button type="button" className="text-btn" onClick={goThorough}>
            Ask in Thorough
          </button>
        ) : (
          <>
            <button type="button" className="text-btn" onClick={openNotes}>
              Open your notes
            </button>{" "}
            to use it.
          </>
        )}
      </Empty>
    );
  return (
    <>
      <p className="side-note">Each one opens the chat it belongs to.</p>
      <ul>
        {reports.map((r) => (
          <ReportRow key={r.id} {...props} report={r} />
        ))}
      </ul>
    </>
  );
}

function Results({ query, ...props }: SidebarProps & { query: string }) {
  const { engine } = useWorkspace();
  const { notes } = useVault();
  const { openNote } = useActions();
  const chats = findChats(props.library.chats ?? [], query, 8, props.library.reports ?? []);
  const reports = findReports(props.library.reports ?? [], query, 6);
  const named = findNotes(notes ?? [], query, 12);
  const inside = useInNotes(engine, query, 8);
  const none = !chats.length && !reports.length && !named.length && !inside.length;
  return (
    <div className="side-scroll" role="region" aria-label="Search results">
      {none && <Empty title={`Nothing found for “${query}”`}>Try fewer words, or ask it as a question in the chat.</Empty>}
      <ResultGroup title="Notes" n={named.length}>
        {named.map((n) => (
          <NoteRow key={n.path} note={n} onOpen={openNote} />
        ))}
      </ResultGroup>
      <ResultGroup title="Inside notes" n={inside.length}>
        {inside.map((h) => (
          <li key={`${h.path}:${h.startLine}`}>
            <Found path={h.path} section={{ ...h, via: [] }} />
          </li>
        ))}
      </ResultGroup>
      <ResultGroup title="Chats" n={chats.length}>
        {chats.map((c) => (
          <ChatRow key={c.id} {...props} chat={c} />
        ))}
      </ResultGroup>
      <ResultGroup title="Reports" n={reports.length}>
        {reports.map((r) => (
          <ReportRow key={r.id} {...props} report={r} />
        ))}
      </ResultGroup>
    </div>
  );
}

function ResultGroup({ title, n, children }: { title: string; n: number; children: React.ReactNode }) {
  if (!n) return null;
  return (
    <section aria-label={title}>
      <h3 className="side-head">
        {title} <span className="count">{count(n)}</span>
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

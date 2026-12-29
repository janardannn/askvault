"use client";

import { useCallback, useEffect, useState } from "react";
import { deleteChat, listChats } from "@/lib/chats";
import { hiddenIn } from "@/lib/hidden";
import { deleteReport, listReports } from "@/lib/reports";
import { Gem } from "./Gem";
import { ConfirmButton, Empty, Loading } from "./ui/controls";
import { ErrorDetails } from "./ui/ErrorBoundary";
import { Icon } from "./ui/Icon";

interface Item {
  id: string;
  kind: "chat" | "report";
  title: string;
}

/** For a fault that nothing smaller could contain. */
export function ErrorPage({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const [choosing, setChoosing] = useState(false);
  return (
    <main className="error-page">
      <Gem size={40} />
      <h1>askvault ran into a problem</h1>
      <p>Your notes are safe, because askvault can only read them. Your chats and reports are saved in your database.</p>
      <div className="broken-actions">
        <button type="button" className="primary" onClick={onRetry}>
          Try again
        </button>
        <button type="button" className="ghost-sm" aria-expanded={choosing} onClick={() => setChoosing((c) => !c)}>
          Delete a chat or report
        </button>
      </div>
      {choosing && <Items />}
      <ErrorDetails error={error} />
    </main>
  );
}

/** One damaged item can be what's wrong, and this is the only place left to delete it. */
function Items() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const [chats, reports] = await Promise.all([listChats(), listReports()]);
    const hidden = hiddenIn(chats);
    setItems([
      ...chats.map((c): Item => ({ id: c.id, kind: "chat", title: hidden.chats.has(c.id) ? "Hidden chat" : c.title })),
      ...reports.map((r): Item => ({ id: r.id, kind: "report", title: hidden.reports.has(r.id) ? "Hidden report" : typeof r.title === "string" ? r.title : "Untitled report" })),
    ]);
  }, []);
  const attempt = useCallback((work: Promise<void>) => void work.catch(() => setFailed(true)), []);
  useEffect(() => attempt(load()), [attempt, load]);

  if (failed) return <Empty title="Your chats and reports couldn’t be opened">Reload the page, then try again.</Empty>;
  if (!items) return <Loading label="Loading your chats and reports" />;
  if (!items.length) return <Empty title="There are no chats or reports" />;
  return (
    <>
      <p className="side-note">If this started after you opened or imported one of these, deleting it may help. This can’t be undone.</p>
      <ul className="plain-list error-items">
        {items.map((x) => (
          <li key={`${x.kind}:${x.id}`}>
            <Icon name={x.kind} size={15} />
            <span className="list-main">{x.title}</span>
            <ConfirmButton
              label={`Delete ${x.kind} ${x.title}`}
              confirm="Delete?"
              onConfirm={() => attempt((x.kind === "chat" ? deleteChat(x.id) : deleteReport(x.id)).then(load))}
            >
              Delete
            </ConfirmButton>
          </li>
        ))}
      </ul>
    </>
  );
}

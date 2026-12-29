"use client";

import { useState } from "react";
import { ago, count, plural, shortDate } from "@/app/lib/format";
import { askStarters, thoroughStarters, type Starter } from "@/app/lib/starters";
import type { Report } from "@/lib/analysis/types";
import type { StoredChat } from "@/lib/chats";
import { meaningIsOn, useMeaningOffer, useSettings } from "@/lib/settings";
import { useActions, type Mode } from "@/lib/use-actions";
import { useVault } from "@/lib/use-vault";
import { useSpotlight } from "@/lib/use-spotlight";
import { useInstead, useWorkspace } from "@/lib/use-workspace";
import { Gem } from "../Gem";
import { ReportState } from "../thorough/ReportState";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { Icon, type IconName } from "../ui/Icon";
import { Empty, Loading } from "../ui/controls";

const RECENT = 5;

export function StartPage({
  mode,
  chats,
  reports,
  onAsk,
}: {
  mode: Mode;
  chats: StoredChat[];
  reports: Report[];
  onAsk: (text: string) => void;
}) {
  const { label, notes, facets, status } = useVault();
  const { openNote, openChat, openReport, draft, openSettings } = useActions();
  const without = useInstead() === "no notes";
  const thorough = mode === "thorough" && !without;
  useSpotlight();
  const recent = [...(notes ?? [])].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, RECENT);
  const starters = thorough ? thoroughStarters(facets) : askStarters(facets, recent);
  const pick = (s: Starter) => (thorough ? draft(s.text, { mode: "thorough", filters: s.filters }) : onAsk(s.text));

  return (
    <div className="start">
      <header className="start-head">
        <Gem size={44} />
        <div>
          <h2>{thorough ? "Read everything about one question" : "What’s on your mind?"}</h2>
          <p>
            {thorough
              ? "Every note you choose is read in full, and every quote is checked against it. You get a report that says what it covered."
              : without
                ? "Your chats, reports and memory are here, and you can go on with any of them. Only your notes can’t be looked up in this browser."
                : `Ask about ${label} the way you’d ask a friend who has read it all. You’ll see exactly where every answer comes from.`}
          </p>
        </div>
      </header>

      {!notes && status?.state !== "error" && <Loading label="Reading your notes for the first time. You can already type a question." />}
      {notes?.length === 0 && !without && (
        <Empty title="No notes found in this folder">
          askvault reads Markdown files, which end in .md.{" "}
          <button type="button" className="text-btn" onClick={() => openSettings("vault")}>
            Choose another folder
          </button>
        </Empty>
      )}

      {!!notes?.length && (
        <dl className="facts">
          <Fact icon="note" n={notes.length} label={notes.length === 1 ? "note" : "notes"} />
          <Fact icon="folder" n={facets.folders.length} label={facets.folders.length === 1 ? "folder" : "folders"} />
          <Fact icon="tag" n={facets.tags.length} label={facets.tags.length === 1 ? "tag" : "tags"} />
          <div className="fact">
            <Icon name="calendar" size={18} />
            <dt>last edit</dt>
            <dd>{recent[0] ? shortDate(recent[0].modifiedAt) : "none"}</dd>
          </div>
        </dl>
      )}

      {starters.length > 0 && (
        <section aria-label="Questions to start from">
          <h3>{thorough ? "Good questions for this" : "Try one of these"}</h3>
          <div className="starters">
            {starters.map((s) => (
              <button key={s.text} type="button" className="starter" onClick={() => pick(s)}>
                <Icon name={s.icon} size={18} />
                <span>{s.text}</span>
                <small>{s.from}</small>
              </button>
            ))}
          </div>
        </section>
      )}

      {!!notes?.length && (
        <p className="start-tip">
          Say exactly what you mean: type <kbd>[[</kbd> for a note, <kbd>@</kbd> for a folder or a date, <kbd>#</kbd> for a tag, or <kbd>/</kbd> for a saved prompt.
        </p>
      )}

      {!thorough && !!notes?.length && <MeaningOffer />}

      <div className="start-cols">
        {recent.length > 0 && (
          <section aria-label="Recent notes">
            <h3>Recently edited notes</h3>
            <ul className="plain-list">
              {recent.map((n) => (
                <li key={n.path}>
                  <button type="button" className="list-row" onClick={() => openNote({ path: n.path })}>
                    <Icon name="note" />
                    <span className="list-main">{n.title}</span>
                    <span className="list-side">{shortDate(n.modifiedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {(chats.length > 0 || reports.length > 0) && (
          <section aria-label="Pick up where you left off">
            <h3>Pick up where you left off</h3>
            <ul className="plain-list">
              {reports.slice(0, 2).map((r) => (
                <ErrorBoundary key={r.id} watch={r} fallback={() => null}>
                  <li>
                    <button type="button" className="list-row" onClick={() => openReport(r.id)}>
                      <Icon name="report" />
                      <span className="list-main">{r.title}</span>
                      <ReportState report={r} />
                    </button>
                  </li>
                </ErrorBoundary>
              ))}
              {chats.slice(0, RECENT - Math.min(2, reports.length)).map((c) => (
                <li key={c.id}>
                  <button type="button" className="list-row" onClick={() => openChat(c.id)}>
                    <Icon name="chat" />
                    <span className="list-main">{c.title}</span>
                    <span className="list-side">{ago(c.updatedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function Fact({ icon, n, label }: { icon: IconName; n: number; label: string }) {
  return (
    <div className="fact">
      <Icon name={icon} size={18} />
      <dt>{label}</dt>
      <dd>{count(n)}</dd>
    </div>
  );
}

/** Offered once per vault. "Not now" is remembered. */
function MeaningOffer() {
  const { vaultId } = useWorkspace();
  const { openSettings } = useActions();
  const settings = useSettings();
  const { notes } = useVault();
  const [isPutAway, putAway] = useMeaningOffer(vaultId);
  if (isPutAway || meaningIsOn(settings, vaultId)) return null;
  return (
    <aside className="offer">
      <Icon name="meaning" size={20} />
      <div>
        <strong>Find notes that mean the same thing in other words</strong>
        <p>
          Search by meaning is off. Turning it on sends {plural(notes?.length ?? 0, "note")} once to be prepared. You’ll see which companies get them, and the price, before you decide.
        </p>
      </div>
      <div className="offer-actions">
        <button type="button" className="ghost-sm" onClick={putAway}>
          Not now
        </button>
        <button type="button" className="primary-sm" onClick={() => openSettings("search")}>
          See what it sends
        </button>
      </div>
    </aside>
  );
}

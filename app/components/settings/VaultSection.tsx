"use client";

import { useMemo, useState } from "react";
import { companyName } from "@/app/lib/companies";
import { ago, anyOf, count, plural } from "@/app/lib/format";
import { describeStatus } from "@/app/lib/status-text";
import { excludedIn, leaveOut, meaningIsOn, useSettings } from "@/lib/settings";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { failure, ResultLine, Row, type Result } from "./parts";

export function VaultSection({ onChangeVault }: { onChangeVault: () => Promise<void> }) {
  const { engine, vaultId } = useWorkspace();
  const excluded = excludedIn(useSettings(), vaultId);
  const { label, status, sync } = useVault();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const working = busy || status?.state === "indexing" || status?.state === "embedding";

  async function rebuild() {
    setBusy(true);
    setResult(null);
    try {
      const s = await engine.rebuild();
      setResult(s.state === "error" ? { ok: false, text: s.message ?? "The index couldn't be rebuilt." } : { ok: true, text: `Done. ${plural(s.notes, "note")} read again.` });
    } catch {
      setResult({ ok: false, text: "The index couldn't be rebuilt. Check that the folder is still there, then try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3>Vault</h3>
      <Row title={label} hint="askvault can only read this folder. It has no way to change your notes.">
        <button type="button" className="ghost-sm" onClick={() => onChangeVault().catch((err) => setResult(failure(err)))}>
          Change folder
        </button>
      </Row>
      <Row
        title={describeStatus(status).text}
        hint={
          status && (
            <>
              {plural(status.sections, "section")} ready to search
              {status.updatedAt ? `, last checked ${ago(status.updatedAt)}` : ""}. It checks by itself when you open askvault, come back to it, or send a message.
            </>
          )
        }
      >
        <button type="button" className="ghost-sm" onClick={sync} disabled={working}>
          Check now
        </button>
      </Row>
      {!!status?.failed.length && (
        <details className="set-details" open>
          <summary>{plural(status.failed.length, "note")} couldn’t be read</summary>
          <p className="side-note">Usually the file is open in another app, or still being downloaded by a sync service. Choose Check now to try again.</p>
          <ul>
            {status.failed.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      )}
      {/* starts again from what is saved, also when another tab saved it */}
      <LeaveOut key={excluded.join("\n")} saved={excluded} />
      <Row title="Read everything again" hint="Rebuilds the index from your notes. Useful if search results look wrong. Your notes, chats and reports aren’t touched.">
        <button type="button" className="ghost-sm" onClick={rebuild} disabled={working}>
          {busy ? "Rebuilding" : "Rebuild index"}
        </button>
      </Row>
      <ResultLine result={result} />
    </>
  );
}

/** Folders that are never read, chosen from the ones that are really there. */
function LeaveOut({ saved }: { saved: string[] }) {
  const { vaultId } = useWorkspace();
  const { facets } = useVault();
  const settings = useSettings();
  const [picked, setPicked] = useState(saved);
  const [query, setQuery] = useState("");

  // folders already left out aren't in the index, so add them back to the list
  const folders = useMemo(() => {
    const known = new Map<string, number | null>(facets.folders.map((f) => [f.path, f.notes]));
    for (const path of saved) if (!known.has(path)) known.set(path, null);
    return [...known].map(([path, notes]) => ({ path, notes })).sort((a, b) => a.path.localeCompare(b.path));
  }, [facets, saved]);
  const q = query.trim().toLowerCase();
  const shown = folders.filter((f) => f.path.toLowerCase().includes(q));

  const above = (path: string) => picked.find((p) => path !== p && path.startsWith(`${p}/`));
  const toggle = (path: string) =>
    // a folder covers everything in it, so its subfolders needn't be listed too
    setPicked((now) => (now.includes(path) ? now.filter((p) => p !== path) : [...now.filter((p) => !p.startsWith(`${path}/`)), path]));

  const changed = JSON.stringify([...picked].sort()) !== JSON.stringify([...saved].sort());
  const added = saved.some((p) => !picked.includes(p));

  return (
    <section className="set-block" aria-labelledby="leave-out">
      <strong id="leave-out">Folders to leave out</strong>
      <span className="muted">
        Notes in these folders are never read, searched or sent anywhere. Answers already written stay in the chat and are sent with it, but the notes themselves no longer are.
      </span>
      {folders.length === 0 ? (
        <span className="muted">This vault has no folders.</span>
      ) : (
        <>
          {folders.length > 10 && (
            <input type="search" className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Find in ${count(folders.length)} folders`} aria-label="Find a folder" />
          )}
          <ul className="check-list">
            {shown.map((f) => {
              const parent = above(f.path);
              return (
                <li key={f.path} style={{ paddingLeft: q ? 0 : (f.path.split("/").length - 1) * 18 }}>
                  <label>
                    <input type="checkbox" checked={picked.includes(f.path) || !!parent} disabled={!!parent} onChange={() => toggle(f.path)} />
                    <span>{q ? f.path : f.path.split("/").pop()}</span>
                    <span className="count">{f.notes === null ? "left out" : plural(f.notes, "note")}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {changed && (
        <div className="set-actions">
          {added && meaningIsOn(settings, vaultId) && <span className="muted">Notes you add back are sent to {anyOf(settings.meaning.providers.map(companyName))} for search by meaning.</span>}
          <button type="button" className="ghost-sm" onClick={() => setPicked(saved)}>
            Undo
          </button>
          <button type="button" className="primary-sm" onClick={() => leaveOut(vaultId, picked)}>
            {picked.length ? `Leave out ${plural(picked.length, "folder")}` : "Leave out nothing"}
          </button>
        </div>
      )}
    </section>
  );
}

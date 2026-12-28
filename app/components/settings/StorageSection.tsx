"use client";

import { useRef, useState } from "react";
import { downloadText } from "@/app/lib/download";
import { ago, count, dayString, plural } from "@/app/lib/format";
import { makeBackup, readBackup } from "@/lib/backup";
import type { Secrets } from "@/lib/secrets";
import { pickDataFolder } from "@/lib/storage/pick";
import type { PlaceStatus } from "@/lib/storage/types";
import { useStorageStatus } from "@/lib/use-storage";
import { useWorkspace } from "@/lib/use-workspace";
import { DatabaseForm, DisconnectDatabase } from "./Database";
import { failure, ResultLine, Row, type Result } from "./parts";

function placeText(p: PlaceStatus): string {
  const last = p.lastSync ? `Last saved ${ago(p.lastSync)}.` : "Nothing saved there yet.";
  if (p.state === "syncing") return "Saving now.";
  if (p.state === "needs-permission") return `Chrome needs your permission to open it again. ${last}`;
  if (p.state === "error") return `${p.message ?? "It couldn't be reached."} ${last}`;
  return last;
}

export function StorageSection({ onSecrets, onSaved }: { onSecrets: (s: Secrets) => void; onSaved: () => Promise<void> }) {
  const { storage } = useWorkspace();
  const { folder, database } = useStorageStatus(storage);
  const [busy, setBusy] = useState(false);
  const [folderResult, setFolderResult] = useState<Result>(null);
  const [dbResult, setDbResult] = useState<Result>(null);
  const [leaving, setLeaving] = useState(false);

  async function run(work: () => Promise<Result | void>, show: (r: Result) => void) {
    setBusy(true);
    show(null);
    try {
      show((await work()) ?? null);
    } catch (err) {
      show(failure(err));
    } finally {
      setBusy(false);
    }
  }

  const choose = () =>
    run(async () => {
      const handle = await pickDataFolder();
      if (!handle) return;
      await storage.connectFolder(handle);
      return { ok: true, text: `Chats, reports and your prompts are now also saved to ${handle.name}.` };
    }, setFolderResult);
  const reopen = () =>
    run(async () => ((await storage.reopenFolder()) ? null : { ok: false, text: "Chrome didn't get permission, so nothing is saved to the folder for now." }), setFolderResult);
  const syncNow = (show: (r: Result) => void) => run(() => storage.syncNow(), show);

  return (
    <>
      <h3>Storage</h3>
      <p className="side-note">Chats, reports and your own prompts are always kept in this browser. You can also keep copies in places you own.</p>

      <Row title={folder ? `Folder: ${folder.name}` : "A folder on this computer"} hint={folder ? placeText(folder) : "Reports are saved as Markdown, chats and your prompts as JSON. A synced folder works too."}>
        {folder?.state === "needs-permission" ? (
          <button type="button" className="primary-sm" onClick={reopen} disabled={busy}>
            Reconnect
          </button>
        ) : folder ? (
          <button type="button" className="ghost-sm" onClick={() => syncNow(setFolderResult)} disabled={busy}>
            Sync now
          </button>
        ) : (
          <button type="button" className="ghost-sm" onClick={choose} disabled={busy}>
            Choose folder
          </button>
        )}
        {folder && (
          <button type="button" className="ghost-sm" onClick={() => run(() => storage.disconnectFolder(), setFolderResult)} disabled={busy}>
            Stop using it
          </button>
        )}
      </Row>
      <p className="set-warning">
        Files in the folder are not encrypted. Anyone who can open the folder can read them, along with any app that syncs it. If you stop using it, the files stay where they are.
      </p>
      <ResultLine result={folderResult} />

      <Row
        title={database ? `Database: ${database.name}` : "Your own online database"}
        hint={database ? placeText(database) : "Keeps your chats, reports, prompts and preferences in step between devices. Needs a free Turso account."}
      >
        {database && (
          <>
            <button type="button" className="ghost-sm" onClick={() => syncNow(setDbResult)} disabled={busy}>
              Sync now
            </button>
            <button type="button" className="ghost-sm" onClick={() => setLeaving((l) => !l)} disabled={busy} aria-expanded={leaving}>
              Disconnect
            </button>
          </>
        )}
      </Row>
      <p className="set-warning good">
        Everything is encrypted here before it is sent, so the database only holds unreadable data. Your notes, the search index and your OpenRouter key are never uploaded.
      </p>
      <ResultLine result={dbResult} />
      {!database && <DatabaseForm onSecrets={onSecrets} />}
      {database && leaving && (
        <DisconnectDatabase
          name={database.name}
          onDone={(secrets, text) => {
            onSecrets(secrets);
            setLeaving(false);
            setDbResult({ ok: true, text });
          }}
        />
      )}
      <ChatFiles onSaved={onSaved} />
    </>
  );
}

const both = (chats: number, reports: number) => [chats && plural(chats, "chat"), reports && plural(reports, "report")].filter(Boolean).join(" and ");

/** A one-off copy of all chats and reports, for a backup or another browser. */
function ChatFiles({ onSaved }: { onSaved: () => Promise<void> }) {
  const file = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<Result>(null);

  async function exportAll() {
    try {
      const backup = await makeBackup();
      downloadText(`askvault-${dayString()}.json`, JSON.stringify(backup, null, 2), "application/json");
      setResult({ ok: true, text: `Exported ${both(backup.chats.length, backup.reports.length) || "an empty file, since there are no chats yet"}.` });
    } catch {
      setResult({ ok: false, text: "The file couldn't be made." });
    }
  }
  async function importFrom(f: File) {
    try {
      const { chats, reports, damaged } = await readBackup(JSON.parse(await f.text()));
      await onSaved();
      const added = both(chats, reports);
      const text = added ? `Imported ${added}.` : damaged ? "Nothing was imported." : "Nothing to import. You already have everything in this file.";
      setResult({ ok: !!added || !damaged, text: damaged ? `${text} ${count(damaged)} ${damaged === 1 ? "was" : "were"} damaged and left out.` : text });
    } catch {
      setResult({ ok: false, text: "That file couldn't be read. Choose one that askvault exported." });
    }
  }

  return (
    <>
      <Row title="Chats and reports as a file" hint="Move them to another browser, or keep a backup. When something exists in both, the newer version is kept.">
        <button type="button" className="ghost-sm" onClick={exportAll}>
          Export
        </button>
        <button type="button" className="ghost-sm" onClick={() => file.current?.click()}>
          Import
        </button>
        <input
          ref={file}
          type="file"
          hidden
          accept="application/json,.json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void importFrom(f);
          }}
        />
      </Row>
      <ResultLine result={result} />
    </>
  );
}

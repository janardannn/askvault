"use client";

import { useRef, useState } from "react";
import { downloadText } from "@/app/lib/download";
import { count, dayString, plural } from "@/app/lib/format";
import { makeBackup, readBackup } from "@/lib/backup";
import { desk } from "@/lib/desk";
import { failure, ResultLine, Row, type Result } from "./parts";

/** Export and import. Where everything is saved gets its own place in the settings. */
export function StorageSection({ onSaved }: { onSaved: () => Promise<void> }) {
  return (
    <>
      <h3>Storage</h3>
      <p className="side-note">Chats, reports, prompts and settings are saved in your database. Saved chats hold no text of your notes, only what you and the model wrote and where it was found.</p>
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
    } catch (err) {
      setResult(failure(err));
    }
  }
  async function importFrom(f: File) {
    try {
      await desk().loaded("chat");
    } catch (err) {
      return setResult(failure(err)); // the file isn't to blame
    }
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
      <Row title="Chats and reports as a file" hint="Keep a backup, or take them to another account. When something exists in both, the newer version is kept.">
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

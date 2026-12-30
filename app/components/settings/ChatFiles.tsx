"use client";

import { useRef, useState } from "react";
import { downloadText } from "@/app/lib/download";
import { count, dayString, plural } from "@/app/lib/format";
import { makeBackup, readBackup } from "@/lib/backup";
import { useHidden } from "@/lib/hidden";
import { desk } from "@/lib/desk";
import { failure, ResultLine, Row, type Result } from "./parts";

const both = (chats: number, reports: number) => [chats && plural(chats, "chat"), reports && plural(reports, "report")].filter(Boolean).join(" and ");

/** Without an answer for this long, whatever is in the way won't go away by itself. */
const STUCK = 3_000;

/** Resolves with how many are left once nothing goes on any more, which is 0 when all went well. */
const allSaved = (onLeft: (count: number) => void) =>
  new Promise<number>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const { count, problem } = desk().unsaved();
      clearTimeout(timer);
      if (!count) return end(0);
      onLeft(count);
      if (problem) timer = setTimeout(() => end(count), STUCK);
    };
    const forget = desk().onUnsaved(look);
    const end = (left: number) => (forget(), resolve(left));
    look();
  });

/** A one-off copy of all chats and reports, for a backup or another browser. */
export function ChatFiles({ onSaved }: { onSaved: () => Promise<void> }) {
  const file = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<Result>(null);
  const { isOpen: withHidden } = useHidden();

  async function exportAll() {
    try {
      const backup = await makeBackup({ withHidden });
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
      const left = added ? await allSaved((n) => setResult({ ok: true, text: `Saving, ${count(n)} to go. Keep this tab open.` })) : 0;
      if (left) return setResult({ ok: false, text: `${count(left)} of what you imported ${left === 1 ? "isn’t" : "aren’t"} saved yet. Keep this tab open until they are.` });
      const text = added ? `Imported ${added}.` : damaged ? "Nothing was imported." : "Nothing to import. You already have everything in this file.";
      setResult({ ok: !!added || !damaged, text: damaged ? `${text} ${count(damaged)} ${damaged === 1 ? "was" : "were"} damaged and left out.` : text });
    } catch {
      setResult({ ok: false, text: "That file couldn't be read. Choose one that askvault exported." });
    }
  }

  return (
    <>
      <Row title="Chats and reports as a file" hint="Keep a backup, or take them to another account. The file isn’t locked, so anybody who has it can read it. When something exists in both, the newer version is kept. Hidden chats only go along while their folder is open.">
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

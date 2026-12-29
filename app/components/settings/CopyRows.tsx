"use client";

import { useEffect, useState } from "react";
import { ago, count, plural } from "@/app/lib/format";
import { hasNotes } from "@/lib/engine/none";
import { savedCopies, startCopy, stopCopy } from "@/lib/saved-copy";
import { useSettings } from "@/lib/settings";
import { useCopyState, type CopyState } from "@/lib/use-copy";
import { useMemory } from "@/lib/use-memory";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { ConfirmButton } from "../ui/controls";
import { failure, ResultLine, Row, type Result } from "./parts";

const without = (paths: string[]): string => {
  if (!paths.length) return "";
  const named = paths.slice(0, 3).join(", ");
  return ` ${plural(paths.length, "note")} ${paths.length === 1 ? "is" : "are"} too large for it: ${named}${paths.length > 3 ? ` and ${count(paths.length - 3)} more` : ""}.`;
};

const wordsFor = (state: CopyState): string => {
  switch (state.is) {
    case "saving":
      return `Saving ${count(state.done)} of ${plural(state.total, "note")}.`;
    case "saved":
      return `${plural(state.notes, "note")}, compared with the folder ${ago(state.at)}.${without(state.tooLarge)} It stays up to date while askvault is open with your passphrase.`;
    case "failed":
      return `It couldn’t be brought up to date. ${state.why} askvault tries again in a few minutes.`;
    default:
      return "It is brought up to date once your passphrase is open and the notes are read.";
  }
};

/** The locked copy of the notes: a yes to it, how it is doing, and deleting it. */
export function CopyRows() {
  const { vaultId, engine, copy } = useWorkspace();
  const { remote } = useMemory();
  const { notes } = useVault();
  const { copies } = useSettings();
  const state = useCopyState();
  const [there, setThere] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const on = copies.includes(vaultId);

  useEffect(() => {
    let live = true;
    if (remote && hasNotes(engine)) savedCopies(remote).then((all) => live && setThere(all.some((c) => c.vaultId === vaultId)), () => {});
    return () => void (live = false);
  }, [remote, engine, vaultId, on, state.is]);

  if (!remote || !hasNotes(engine)) return null;

  async function remove() {
    setResult(null);
    try {
      await stopCopy(remote!, vaultId);
      setThere(false);
      setResult({ ok: true, text: "The saved copy is deleted." });
    } catch (err) {
      setResult(failure(err));
    }
  }

  return (
    <>
      {copy ? (
        <Row title="You are using the saved copy" hint={`From ${ago(copy.at)}. It is kept up to date in the browser that has the folder.`} />
      ) : on ? (
        <Row title="A saved copy of these notes" hint={wordsFor(state)} />
      ) : (
        <Row
          title="Use your notes in any browser"
          hint={`${notes?.length ? `All ${plural(notes.length, "note")} are` : "Your notes are"} cut into chunks, locked with your passphrase here, and saved in your database. No folder that is left out. With the passphrase, askvault can then read them where it can’t open the folder. Without it, nobody can.`}
        >
          <button type="button" className="ghost-sm" onClick={() => startCopy(vaultId)}>
            Save a locked copy
          </button>
        </Row>
      )}
      {(on || there) && (
        <Row title="Delete the saved copy" hint="Your notes on this computer aren’t touched.">
          <ConfirmButton confirm="Delete the copy?" onConfirm={() => void remove()}>
            Delete copy
          </ConfirmButton>
        </Row>
      )}
      <ResultLine result={result} />
    </>
  );
}

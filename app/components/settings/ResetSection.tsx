"use client";

import { useState } from "react";
import { useStorageStatus } from "@/lib/use-storage";
import { useWorkspace } from "@/lib/use-workspace";
import { ConfirmButton } from "../ui/controls";
import { failure, ResultLine, Row, type Result } from "./parts";

export function ResetSection({ onRemoveKey, onRemoveAll }: { onRemoveKey: () => void; onRemoveAll: () => Promise<void> }) {
  const { storage } = useWorkspace();
  const { folder, database } = useStorageStatus(storage);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const copies = [folder && `the folder ${folder.name}`, database && `the database ${database.name}`].filter(Boolean).join(" and ");

  async function removeAll() {
    setBusy(true);
    try {
      await onRemoveAll();
    } catch (err) {
      setResult(failure(err));
      setBusy(false);
    }
  }

  return (
    <>
      <h3>Reset</h3>
      <Row
        title="Remove my key"
        hint={`Chats, reports and settings stay. You'll need the key again to continue.${database ? " The database token is removed too." : ""}`}
      >
        <ConfirmButton confirm="Yes, remove it" onConfirm={onRemoveKey}>
          Remove key
        </ConfirmButton>
      </Row>
      <Row
        title="Remove everything from this browser"
        hint={`Deletes your key, chats, reports, prompts, settings and search index here. This can't be undone. Your notes are not touched.${copies ? ` Copies in ${copies} stay.` : ""}`}
      >
        <ConfirmButton confirm="Yes, delete it all" disabled={busy} onConfirm={() => void removeAll()}>
          Remove everything
        </ConfirmButton>
      </Row>
      <ResultLine result={result} />
    </>
  );
}

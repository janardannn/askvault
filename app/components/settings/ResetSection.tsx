"use client";

import { useState } from "react";
import { ConfirmButton } from "../ui/controls";
import { failure, ResultLine, Row, type Result } from "./parts";

export function ResetSection({ onRemoveKey, onRemoveAll }: { onRemoveKey: () => void; onRemoveAll: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);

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
        hint="Chats, reports and settings stay. You'll need the key again to continue."
      >
        <ConfirmButton confirm="Yes, remove it" onConfirm={onRemoveKey}>
          Remove key
        </ConfirmButton>
      </Row>
      <Row
        title="Remove everything from this browser"
        hint="Deletes the link to your folder, the search index, and anything an earlier version of askvault kept here. Your chats, reports, prompts and settings stay in your database. Your notes are not touched."
      >
        <ConfirmButton confirm="Yes, delete it all" disabled={busy} onConfirm={() => void removeAll()}>
          Remove everything
        </ConfirmButton>
      </Row>
      <ResultLine result={result} />
    </>
  );
}

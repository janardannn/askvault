"use client";

import { useState } from "react";
import { deleteAccount, signOutEverywhere } from "@/lib/account";
import { useAccount } from "@/lib/use-account";
import { ConfirmButton } from "../ui/controls";
import { failure, ResultLine, Row, type Result } from "./parts";

/** Who is signed in, and leaving. */
export function AccountSection() {
  const { me, signOut, onDeleted } = useAccount();
  const [empty, setEmpty] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const { person, database } = me;
  if (!person) return null;

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setResult(null);
    try {
      await work();
    } catch (err) {
      setResult(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3>Account</h3>
      <Row title={person.name} hint={`${person.email}, signed in with Google.`}>
        <button type="button" className="ghost-sm" disabled={busy} onClick={() => void run(() => signOut())}>
          Sign out
        </button>
      </Row>
      {person.work && (
        <p className="set-warning">This looks like a work or school account. Whoever runs it can close it, and then you can’t get into your askvault. Export your chats now and then, or use a personal Google account.</p>
      )}
      <Row title="Sign out everywhere" hint="On every computer and phone, this one too. Useful after using somebody else’s.">
        <ConfirmButton confirm="Sign out everywhere?" disabled={busy} onConfirm={() => void run(() => signOut(signOutEverywhere))}>
          Sign out everywhere
        </ConfirmButton>
      </Row>
      <section className="set-block" aria-labelledby="delete-account">
        <strong id="delete-account">Delete my account</strong>
        <span className="muted">Removes your name, your email address, your OpenRouter key and the address of your database from askvault. Your notes aren’t touched. This can’t be undone.</span>
        {database && (
          <label className="tick">
            <input type="checkbox" checked={empty} onChange={(e) => setEmpty(e.target.checked)} />
            <span>
              Also delete everything askvault saved in {database.host}
              <small className="muted"> {empty ? "" : "It stays there, but can never be opened again."}</small>
            </span>
          </label>
        )}
        <div className="set-actions">
          <ConfirmButton confirm="Yes, delete my account" disabled={busy} onConfirm={() => void run(() => deleteAccount(empty && !!database).then(onDeleted))}>
            Delete my account
          </ConfirmButton>
        </div>
      </section>
      <ResultLine result={result} />
    </>
  );
}

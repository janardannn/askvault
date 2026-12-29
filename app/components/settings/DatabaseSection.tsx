"use client";

import { useState } from "react";
import { disconnectDatabase } from "@/lib/account";
import { useAccount } from "@/lib/use-account";
import { ConnectDatabase, KIND_NAMES } from "../gate/ConnectDatabase";
import { ConfirmButton } from "../ui/controls";
import { failure, ResultLine, Row, type Result } from "./parts";

/** Where everything is saved, and moving it. */
export function DatabaseSection({ children }: { children?: React.ReactNode }) {
  const { me, startAgain } = useAccount();
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const { database } = me;

  async function disconnect() {
    setBusy(true);
    setResult(null);
    try {
      await startAgain(disconnectDatabase);
    } catch (err) {
      setResult(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3>Your database</h3>
      <p className="set-lead">
        Chats, reports, settings, prompts and what search by meaning needs are saved in your own database. The askvault server encrypts them before that, so whoever runs the database sees only how much there is.
      </p>
      {database && (
        <Row title={KIND_NAMES[database.kind]} hint={database.host}>
          <button type="button" className="ghost-sm" aria-expanded={moving} onClick={() => setMoving(!moving)}>
            {moving ? "Close" : "Move to another"}
          </button>
        </Row>
      )}
      {moving && <ConnectDatabase me={me} moving onDone={() => void startAgain()} />}
      {children}
      <Row title="Disconnect it" hint="Everything stays in your database. askvault forgets its address, and asks for one when you go on. Connect the same one again to have it all back.">
        <ConfirmButton confirm="Disconnect it?" disabled={busy} onConfirm={() => void disconnect()}>
          Disconnect
        </ConfirmButton>
      </Row>
      <ResultLine result={result} />
    </>
  );
}

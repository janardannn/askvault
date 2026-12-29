"use client";

import { useState, type FormEvent } from "react";
import { count } from "@/app/lib/format";
import { checkDatabase, connectDatabase } from "@/lib/account";
import type { DatabaseCheck, DatabaseKind, Me, MoveStep } from "@/lib/api";
import { Icon } from "../ui/Icon";
import { ErrorText, messageOf } from "./GateFrame";

export const KIND_NAMES: Record<DatabaseKind, string> = { postgresql: "Postgres", mysql: "MySQL", sqlserver: "SQL Server", sqlite: "SQLite (Turso)" };

interface Maker {
  name: string;
  kind: DatabaseKind;
  note: string;
  url: string;
  steps: string[];
}
const MAKERS: Maker[] = [
  {
    name: "Neon",
    kind: "postgresql",
    note: "Free, and the quickest to set up",
    url: "https://neon.com",
    steps: ["Sign up with your own account, not a work one.", "Create a project in the region closest to you.", "Press Connect and copy the connection string."],
  },
  {
    name: "Supabase",
    kind: "postgresql",
    note: "Free",
    url: "https://supabase.com",
    steps: ["Create a project and keep the database password.", "Press Connect, choose Session pooler, and copy the address.", "Put your password where it says [YOUR-PASSWORD]."],
  },
  {
    name: "Turso",
    kind: "sqlite",
    note: "Free",
    url: "https://turso.tech",
    steps: ["Create a database and copy its address, which starts with libsql://.", "Create a token for it that can read and write.", "Put them together: address?authToken=token"],
  },
  { name: "PlanetScale", kind: "mysql", note: "Paid", url: "https://planetscale.com", steps: ["Create a database.", "Press Connect, choose Prisma, and copy the address that starts with mysql://."] },
];

type Found = Extract<DatabaseCheck, { ok: true }>;

/** Asks for a database, says what it found there and what it would add, and connects it after a yes. */
export function ConnectDatabase({ me, onDone, moving = false }: { me: Me; onDone: (me: Me) => void; /** Everything saved so far comes along. */ moving?: boolean }) {
  const [address, setAddress] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<"checking" | "connecting" | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [erase, setErase] = useState(false);
  const [step, setStep] = useState<MoveStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const makers = MAKERS.filter((m) => me.offers.includes(m.kind));

  async function look(e: FormEvent) {
    e.preventDefault();
    setBusy("checking");
    setError(null);
    try {
      const result = await checkDatabase(address.trim());
      if (result.ok) setFound(result);
      else setError(result.message);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  }
  async function connect() {
    setBusy("connecting");
    setError(null);
    try {
      const next = await connectDatabase({ address: address.trim(), ...(erase && { erase }), ...(moving && { move: true }) }, setStep);
      setAddress("");
      onDone(next);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
      setStep(null);
    }
  }
  const again = () => {
    setFound(null);
    setErase(false);
    setError(null);
  };

  if (found) {
    const other = found.holds === "other";
    return (
      <div className="form">
        <div className="found-db">
          <span className="tile tone-chat">
            <Icon name="database" size={20} />
          </span>
          <div>
            <strong>{KIND_NAMES[found.kind]}</strong>
            <small>{found.host}</small>
          </div>
          <button type="button" className="ghost-sm" onClick={again} disabled={!!busy}>
            Change
          </button>
        </div>
        {found.holds === "yours" && <p className="lead">{moving ? "Some of your askvault data is in this database already. What you have now is added to it, and the newer version of each thing stays." : "Your askvault data is in this database. Connecting brings all of it back."}</p>}
        {found.holds === "nothing" && (
          <>
            <p className="lead">It can be reached. askvault will add one table of its own, called askvault_store, and touch nothing else in there.</p>
            <details className="show-sql">
              <summary>Show exactly what will run</summary>
              <pre>{found.statements.join("\n\n")}</pre>
            </details>
          </>
        )}
        {other && (
          <>
            <p className="lead">This database holds the askvault data of another account. It is encrypted, so it can’t be opened here.</p>
            <label className="check-line">
              <input type="checkbox" checked={erase} onChange={(e) => setErase(e.target.checked)} />
              Delete that data for good, and start fresh in this database.
            </label>
          </>
        )}
        {!found.certified && <p className="set-warning">The connection is encrypted, but this database can’t prove who it is. That is normal for Supabase. With any other company, check the address again.</p>}
        <ErrorText text={error} />
        {step && <Progress step={step} />}
        <button type="button" className="primary" onClick={() => void connect()} disabled={!!busy || (other && !erase)}>
          {busy ? (moving ? "Copying everything" : "Connecting") : moving ? "Copy everything and switch" : found.holds === "nothing" ? "Add the table and connect" : other ? "Erase and connect" : "Connect"}
        </button>
      </div>
    );
  }

  return (
    <form className="form" onSubmit={look}>
      <label>
        Address of your database
        <span className="secret-box">
          <textarea
            className={`field ${shown ? "" : "secret"}`}
            rows={2}
            value={address}
            onChange={(e) => setAddress(e.target.value.replace(/\s+/g, ""))}
            placeholder={makers[0]?.kind === "postgresql" ? "postgresql://user:password@host/name" : ""}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="db-hint"
          />
          <button type="button" className="ghost-sm" aria-pressed={shown} onClick={() => setShown((s) => !s)}>
            <Icon name="eye" size={14} />
            {shown ? "Hide" : "Show"}
          </button>
        </span>
        <span id="db-hint" className="fineprint">
          It contains a password, so the server keeps it encrypted and never shows it again.
        </span>
      </label>
      <ErrorText text={error} />
      <button type="submit" className="primary" disabled={!address || !!busy}>
        {busy ? "Trying to reach it" : "Check it"}
      </button>
      <div className="makers">
        <p>Don’t have one yet? Any of these works.</p>
        {makers.map((m, i) => (
          <details key={m.name} name="makers" open={i === 0}>
            <summary>
              <strong>{m.name}</strong>
              <small>{m.note}</small>
              <Icon name="down" size={12} />
            </summary>
            <ol>
              {m.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <a className="ghost-sm" href={m.url} target="_blank" rel="noreferrer">
              Open {m.name}
              <Icon name="external" size={12} />
            </a>
          </details>
        ))}
      </div>
    </form>
  );
}

function Progress({ step: { done, total } }: { step: MoveStep }) {
  return (
    <div role="status">
      <div className="bar">
        <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <p className="fineprint">
        {count(done)} of {count(total)} copied. Your old database stays connected until all of it is over.
      </p>
    </div>
  );
}

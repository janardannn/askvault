"use client";

import { useId, useState } from "react";
import { useCompanies } from "@/app/lib/companies";
import { anyOf } from "@/app/lib/format";
import { excludedIn, useSettings, type Agreement } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";
import { useWorkspace } from "@/lib/use-workspace";
import { Loading } from "../ui/controls";
import { ResultLine } from "./parts";

/** The model being looked at, and who would get the notes with it. */
export function useChoice(saved: Agreement, on: boolean) {
  const [id, setId] = useState(saved.model);
  const { companies, failed, retry } = useCompanies(id);
  return {
    id,
    setId,
    companies,
    failed,
    retry,
    names: companies && anyOf(companies.map((c) => c.name)),
    agreed: on && id === saved.model && !!companies?.every((c) => saved.providers.includes(c.slug)),
    switching: on && id !== saved.model,
  };
}

interface ConsentProps {
  title: string;
  on: boolean;
  choice: ReturnType<typeof useChoice>;
  models: { id: string; label: string; maker: string; note: string }[];
  priceOf: (id: string) => string;
  /** What the companies would get: "your notes". */
  what: string;
  /** What the person says yes to: "send my notes". */
  yes: string;
  /** False while something else has to be known first. */
  ready?: boolean;
  onAgree: (yes: Agreement) => void;
  onDone: () => void;
  children: React.ReactNode;
}

/** Nothing is sent until the person has seen who gets what, and the price. */
export function Consent({ title, on, choice, models, priceOf, what, yes, ready = true, onAgree, onDone, children }: ConsentProps) {
  const { vaultId } = useWorkspace();
  const name = useId();
  const { id, setId, companies, failed, retry, names, agreed, switching } = choice;

  function agree() {
    if (!companies) return;
    onAgree({ enabled: true, model: id, vaultId, providers: companies.map((c) => c.slug) });
    onDone();
  }

  return (
    <section className="consent" aria-labelledby={`${name}title`}>
      <h4 id={`${name}title`}>{on ? "Change the model" : title}</h4>
      <fieldset>
        <legend>Model</legend>
        {models.map((m) => (
          <label key={m.id} className={`option ${m.id === id ? "on" : ""}`}>
            <input type="radio" name={name} checked={m.id === id} onChange={() => setId(m.id)} />
            <span className="lib-text">
              <strong>
                {m.label} <span className="muted">made by {m.maker}</span>
              </strong>
              <span className="muted">{m.note}</span>
            </span>
            <span className="option-price">{priceOf(m.id)}</span>
          </label>
        ))}
      </fieldset>
      {failed ? (
        <div className="consent-unknown">
          <ResultLine result={{ ok: false, text: `The list of companies that would get ${what} couldn't be loaded, so there is nothing to agree to yet. Check your connection.` }} />
          <button type="button" className="ghost-sm" onClick={retry}>
            Try again
          </button>
        </div>
      ) : (
        !names && <Loading label={`Asking OpenRouter which companies would get ${what}`} />
      )}
      {children}
      <div className="set-actions">
        <button type="button" className="ghost-sm" onClick={onDone}>
          {on ? "Keep the current one" : "Not now"}
        </button>
        <button type="button" className="primary-sm" disabled={!ready || !names || agreed} onClick={agree}>
          {!names ? `Yes, ${yes}` : switching ? `Send them to ${names} and switch` : `Yes, ${yes} to ${names}`}
        </button>
      </div>
    </section>
  );
}

export const NoOthers = () => <li>No other company gets them. If OpenRouter adds one for this model, askvault doesn’t use it until you agree.</li>;

/** Training and left-out folders work the same for everything that is sent. */
export function SafetyFacts() {
  const { vaultId } = useWorkspace();
  const { openSettings } = useActions();
  const settings = useSettings();
  const excluded = excludedIn(settings, vaultId);
  return (
    <>
      <li>{settings.allowTraining ? "You allow providers that may train on your notes. You can turn that off under Models." : "A company that may train on your notes is skipped."}</li>
      <li>
        {excluded.length ? `Left out, and never sent: ${excluded.join(", ")}.` : "No folders are left out."}{" "}
        <button type="button" className="text-btn" onClick={() => openSettings("vault")}>
          {excluded.length ? "Leave out more" : "Leave some out"}
        </button>
      </li>
    </>
  );
}

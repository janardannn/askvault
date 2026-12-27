"use client";

import { useEffect, useState } from "react";
import { EMBEDDING_MODELS, embeddingCost, embeddingModel } from "@/app/lib/embedding-models";
import { count, money, plural } from "@/app/lib/format";
import { meaningIsOn, saveSettings, useSettings } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { Loading, Toggle } from "../ui/controls";
import { ResultLine, Row } from "./parts";

export function SearchSection() {
  const { vaultId } = useWorkspace();
  const { status, label } = useVault();
  const settings = useSettings();
  const on = meaningIsOn(settings, vaultId);
  const [asking, setAsking] = useState(false);
  const current = embeddingModel(settings.meaning.model);

  function turnOff() {
    saveSettings({ meaning: { ...settings.meaning, enabled: false } });
    setAsking(false);
  }

  return (
    <>
      <h3>Search</h3>
      <Row title="Search by words" hint="Always on. Runs on this device, and sends nothing.">
        <span className="state state-ok">On</span>
      </Row>
      <Row
        title="Search by meaning"
        hint="Also finds notes that say the same thing in other words, such as “berth fees” when you ask about mooring costs. A model turns each note into numbers that can be compared."
      >
        <Toggle on={on} label="Search by meaning" onChange={(next) => (next ? setAsking(true) : turnOff())} />
      </Row>

      {settings.meaning.enabled && !on && (
        <p className="side-note">You agreed to this for another vault. {label} needs its own yes.</p>
      )}
      {on && !asking && (
        <Row
          title={current?.label ?? settings.meaning.model}
          hint={
            status?.state === "embedding"
              ? `Preparing your notes: ${count(status.done ?? 0)} of ${count(status.total ?? 0)} sections.`
              : status && status.embedded < status.sections
                ? `${count(status.embedded)} of ${count(status.sections)} sections are ready. The rest still only match by words.`
                : `From ${current?.company ?? "the provider you chose"}. All ${count(status?.sections ?? 0)} sections are ready. New and changed notes are sent as you edit them.`
          }
        >
          <button type="button" className="ghost-sm" onClick={() => setAsking(true)}>
            Change model
          </button>
        </Row>
      )}
      {on && status?.state === "error" && <ResultLine result={{ ok: false, text: status.message ?? "Preparing search by meaning stopped. Search by words still works." }} />}
      {asking && <Consent on={on} onDone={() => setAsking(false)} />}
    </>
  );
}

/** Nothing is sent until the person has seen who gets the notes, how many, and the price. */
function Consent({ on, onDone }: { on: boolean; onDone: () => void }) {
  const { engine, vaultId } = useWorkspace();
  const { notes, label } = useVault();
  const { openSettings } = useActions();
  const settings = useSettings();
  const [id, setId] = useState(settings.meaning.model);
  const [size, setSize] = useState<{ sections: number; tokens: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const { excluded } = settings;

  useEffect(() => {
    let live = true;
    engine.estimateEmbedding().then((s) => live && setSize(s), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [engine, notes, excluded]);

  // the engine counts what the last model still has to prepare; another model starts from nothing
  const everything = (notes ?? []).reduce((sum, n) => sum + Math.ceil((n.sizeKB * 1024) / 4), 0);
  const tokensFor = (m: string) => (m === settings.meaning.model ? size!.tokens : Math.max(size!.tokens, everything));
  const model = embeddingModel(id);
  const tokens = size && tokensFor(id);
  const cost = tokens === null ? null : embeddingCost(id, tokens);
  const company = model?.company ?? "the provider";
  const same = on && id === settings.meaning.model;

  function agree() {
    saveSettings({ meaning: { enabled: true, model: id, vaultId } });
    onDone();
  }

  return (
    <section className="consent" aria-labelledby="consent-title">
      <h4 id="consent-title">{on ? "Change the model" : `Send the notes in ${label} to be prepared?`}</h4>
      <fieldset>
        <legend>Model</legend>
        {EMBEDDING_MODELS.map((m) => {
          const price = size && embeddingCost(m.id, tokensFor(m.id));
          return (
            <label key={m.id} className={`option ${m.id === id ? "on" : ""}`}>
              <input type="radio" name="embedding-model" checked={m.id === id} onChange={() => setId(m.id)} />
              <span className="lib-text">
                <strong>
                  {m.label} <span className="muted">from {m.company}</span>
                </strong>
                <span className="muted">{m.note}</span>
              </span>
              <span className="option-price">{typeof price === "number" ? money(price) : `$${m.price} per million tokens`}</span>
            </label>
          );
        })}
      </fieldset>
      {failed ? (
        <ResultLine result={{ ok: false, text: "The size of your vault couldn't be worked out, so there is no price to show. Check the index under Vault, then try again." }} />
      ) : tokens === null ? (
        <Loading label="Working out the size and price" />
      ) : (
        <ul className="consent-facts">
          <li>
            <strong>
              {tokens === 0
                ? `Your notes are already prepared with this model, so nothing is sent to ${company} now.`
                : `Every note is sent once to ${company}, through OpenRouter: ${plural(notes?.length ?? 0, "note")}, about ${count(tokens)} tokens.`}
            </strong>{" "}
            After that, only notes you add or change are sent, and each question you ask.
          </li>
          <li>It costs about {typeof cost === "number" ? money(cost) : "an unknown amount"} on your OpenRouter key.</li>
          <li>{settings.allowTraining ? "You allow providers that may train on your notes. You can turn that off under Models." : "Only providers that promise not to train on your notes are used."}</li>
          <li>
            {excluded.length ? `Left out, and never sent: ${excluded.join(", ")}.` : "No folders are left out."}{" "}
            <button type="button" className="text-btn" onClick={() => openSettings("vault")}>
              {excluded.length ? "Leave out more" : "Leave some out"}
            </button>
          </li>
          {on && !same && <li>Changing the model sends every note again. The old model’s results are no longer used.</li>}
        </ul>
      )}
      <div className="set-actions">
        <button type="button" className="ghost-sm" onClick={onDone}>
          {on ? "Keep the current one" : "Not now"}
        </button>
        <button type="button" className="primary-sm" disabled={!size || same} onClick={agree}>
          {on ? `Send them to ${company} and switch` : `Yes, send my notes to ${company}`}
        </button>
      </div>
    </section>
  );
}

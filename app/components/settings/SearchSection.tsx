"use client";

import { useEffect, useState } from "react";
import { companyName, useCompanies } from "@/app/lib/companies";
import { EMBEDDING_MODELS, embeddingCost, embeddingModel } from "@/app/lib/embedding-models";
import { anyOf, count, money, plural, roughly } from "@/app/lib/format";
import { excludedIn, meaningIsOn, saveSettings, useSettings } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { EngineNotice } from "../shell/EngineNotice";
import { Loading, Toggle } from "../ui/controls";
import { ResultLine, Row } from "./parts";

type FolderSteps = React.ComponentProps<typeof EngineNotice>;

export function SearchSection({ onAllow, onChangeVault }: FolderSteps) {
  const { vaultId } = useWorkspace();
  const { status, label } = useVault();
  const settings = useSettings();
  const { meaning } = settings;
  const on = meaningIsOn(settings, vaultId);
  const [asking, setAsking] = useState(false);
  const companies = anyOf(meaning.providers.map(companyName));

  function turnOff() {
    saveSettings((now) => ({ meaning: { ...now.meaning, enabled: false } }));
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

      {meaning.enabled && !on && !asking && (
        <p className="set-warning">
          {meaning.vaultId === vaultId
            ? "askvault now names every company that gets your notes, and sends them to no other. Search by meaning is paused until you agree again."
            : `You agreed to this for another vault. ${label} needs its own yes.`}
        </p>
      )}
      {on && !asking && (
        <Row
          title={embeddingModel(meaning.model)?.label ?? meaning.model}
          hint={
            <>
              {status?.state === "embedding"
                ? `Preparing your notes: ${count(status.done ?? 0)} of ${count(status.total ?? 0)} sections.`
                : status && status.embedded < status.sections
                  ? `${count(status.embedded)} of ${count(status.sections)} sections are ready. The rest still only match by words.`
                  : `All ${count(status?.sections ?? 0)} sections are ready.`}{" "}
              New and changed notes are sent as you edit them, only to {companies}.
            </>
          }
        >
          <button type="button" className="ghost-sm" onClick={() => setAsking(true)}>
            Change model
          </button>
        </Row>
      )}
      {on && status?.state === "error" && <ResultLine result={{ ok: false, text: status.message ?? "Preparing search by meaning stopped. Search by words still works." }} />}
      {asking && <Consent on={on} onDone={() => setAsking(false)} onAllow={onAllow} onChangeVault={onChangeVault} />}
    </>
  );
}

type Size = Awaited<ReturnType<ReturnType<typeof useWorkspace>["engine"]["estimateEmbedding"]>>;

/** What each model would still send. Worked out again whenever the notes are read again. */
function useSizes(excluded: string[]) {
  const { engine } = useWorkspace();
  const { notes, status } = useVault();
  const [sizes, setSizes] = useState<Record<string, Size> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all(EMBEDDING_MODELS.map(async ({ id }) => [id, await engine.estimateEmbedding(id)] as const)).then(
      (list) => {
        if (!live) return;
        setSizes(Object.fromEntries(list));
        setFailed(false);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [engine, notes, excluded, status?.state, status?.updatedAt]);
  return { sizes, failed };
}

/** Nothing is sent until the person has seen who gets the notes, how many, and the price. */
function Consent({ on, onDone, ...folder }: { on: boolean; onDone: () => void } & FolderSteps) {
  const { vaultId } = useWorkspace();
  const { notes, label, status } = useVault();
  const { openSettings } = useActions();
  const settings = useSettings();
  const { meaning } = settings;
  const excluded = excludedIn(settings, vaultId);
  const [id, setId] = useState(meaning.model);
  const { sizes, failed } = useSizes(excluded);
  const { companies, failed: unnamed, retry } = useCompanies(id);

  const size = sizes?.[id];
  const ready = !!size?.ready;
  const cost = size && embeddingCost(id, size.tokens);
  const names = companies && anyOf(companies.map((c) => c.name));
  const agreed = on && id === meaning.model && !!companies?.every((c) => meaning.providers.includes(c.slug));
  const some = ready && !!status && size.sections < status.sections;

  function agree() {
    if (!companies) return;
    saveSettings({ meaning: { enabled: true, model: id, vaultId, providers: companies.map((c) => c.slug) } });
    onDone();
  }

  return (
    <section className="consent" aria-labelledby="consent-title">
      <h4 id="consent-title">{on ? "Change the model" : `Send the notes in ${label} to be prepared?`}</h4>
      <fieldset>
        <legend>Model</legend>
        {EMBEDDING_MODELS.map((m) => {
          const s = sizes?.[m.id];
          return (
            <label key={m.id} className={`option ${m.id === id ? "on" : ""}`}>
              <input type="radio" name="embedding-model" checked={m.id === id} onChange={() => setId(m.id)} />
              <span className="lib-text">
                <strong>
                  {m.label} <span className="muted">made by {m.maker}</span>
                </strong>
                <span className="muted">{m.note}</span>
              </span>
              <span className="option-price">{s?.ready ? (s.tokens ? money(embeddingCost(m.id, s.tokens)!) : "already prepared") : `$${m.price} per million tokens`}</span>
            </label>
          );
        })}
      </fieldset>
      {failed ? (
        <ResultLine result={{ ok: false, text: "The size of your vault couldn't be worked out, so there is no price to show. Check the index under Vault, then try again." }} />
      ) : !size ? (
        <Loading label="Working out the size and price" />
      ) : !ready && status?.state === "error" ? (
        <EngineNotice {...folder} />
      ) : !ready ? (
        <Loading label="Still reading your notes. The size and price appear once every note has been read." />
      ) : null}
      {unnamed ? (
        <div className="consent-unknown">
          <ResultLine result={{ ok: false, text: "The list of companies that would get your notes couldn't be loaded, so there is nothing to agree to yet. Check your connection." }} />
          <button type="button" className="ghost-sm" onClick={retry}>
            Try again
          </button>
        </div>
      ) : (
        !names && <Loading label="Asking OpenRouter which companies would get your notes" />
      )}
      {ready && names && !failed && (
        <ul className="consent-facts">
          <li>
            <strong>
              {size.tokens === 0
                ? `Your notes are already prepared with this model, so nothing is sent to ${names} now.`
                : some
                  ? `${plural(size.sections, "section")} of your notes that this model hasn’t prepared yet, about ${count(size.tokens)} tokens, are sent once to ${names}, through OpenRouter.`
                  : `Every note is sent once, with its name, to ${names}, through OpenRouter: ${plural(notes?.length ?? 0, "note")}, about ${count(size.tokens)} tokens.`}
            </strong>{" "}
            After that, only notes you add, change or rename are sent, and each question you ask.
          </li>
          <li>No other company gets them. If OpenRouter adds one for this model, askvault doesn’t use it until you agree.</li>
          {size.tokens > 0 && <li>It costs {typeof cost === "number" ? roughly(cost) : "an unknown amount"} on your OpenRouter key.</li>}
          <li>{settings.allowTraining ? "You allow providers that may train on your notes. You can turn that off under Models." : "A company that may train on your notes is skipped."}</li>
          <li>
            {excluded.length ? `Left out, and never sent: ${excluded.join(", ")}.` : "No folders are left out."}{" "}
            <button type="button" className="text-btn" onClick={() => openSettings("vault")}>
              {excluded.length ? "Leave out more" : "Leave some out"}
            </button>
          </li>
          {on && id !== meaning.model && <li>The old model’s results are no longer used.</li>}
        </ul>
      )}
      <div className="set-actions">
        <button type="button" className="ghost-sm" onClick={onDone}>
          {on ? "Keep the current one" : "Not now"}
        </button>
        <button type="button" className="primary-sm" disabled={!ready || !names || failed || agreed} onClick={agree}>
          {!names ? "Yes, send my notes" : on && id !== meaning.model ? `Send them to ${names} and switch` : `Yes, send my notes to ${names}`}
        </button>
      </div>
    </section>
  );
}

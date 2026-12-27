"use client";

import { useState } from "react";
import { companyName } from "@/app/lib/companies";
import { anyOf } from "@/app/lib/format";
import { RERANK_MODELS, rerankModel, searchPrice } from "@/app/lib/rerank-models";
import { rerankIsOn, saveSettings, useSettings } from "@/lib/settings";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { Toggle } from "../ui/controls";
import { Consent, NoOthers, SafetyFacts, useChoice } from "./consent-parts";
import { ResultLine, Row } from "./parts";

/** A second model that puts the best matches first. Off until the person agrees to who reads them. */
export function BestFirst() {
  const { vaultId } = useWorkspace();
  const { status, label } = useVault();
  const settings = useSettings();
  const { rerank } = settings;
  const on = rerankIsOn(settings, vaultId);
  const [asking, setAsking] = useState(false);

  function turnOff() {
    saveSettings((now) => ({ rerank: { ...now.rerank, enabled: false } }));
    setAsking(false);
  }

  return (
    <>
      <Row
        title="Put the best matches first"
        hint="A second model reads the 40 best matches of each search the assistant makes, and puts the most useful ones first. Works with search by meaning on or off."
      >
        <Toggle on={on} label="Put the best matches first" onChange={(next) => (next ? setAsking(true) : turnOff())} />
      </Row>
      {rerank.enabled && !on && !asking && rerank.vaultId !== vaultId && (
        <p className="set-warning">You agreed to this for another vault. {label} needs its own yes.</p>
      )}
      {on && !asking && (
        <Row
          title={rerankModel(rerank.model)?.label ?? rerank.model}
          hint={`For every search the assistant makes, the question and up to 40 short sections of your notes are sent, only to ${anyOf(rerank.providers.map(companyName))}. That costs ${searchPrice(rerank.model)} each time.`}
        >
          <button type="button" className="ghost-sm" onClick={() => setAsking(true)}>
            Change model
          </button>
        </Row>
      )}
      {on && !asking && status?.rerankProblem && (
        <ResultLine result={{ ok: false, text: `${status.rerankProblem} Reload the page to try again, or choose another model.` }} />
      )}
      {asking && <BestFirstConsent on={on} onDone={() => setAsking(false)} />}
    </>
  );
}

function BestFirstConsent({ on, onDone }: { on: boolean; onDone: () => void }) {
  const { label } = useVault();
  const choice = useChoice(useSettings().rerank, on);
  return (
    <Consent
      title={`Let a second model read the best matches in ${label}?`}
      on={on}
      choice={choice}
      models={RERANK_MODELS}
      priceOf={(id) => `${searchPrice(id)} per search`}
      what="your matches"
      yes="send matches"
      onAgree={(rerank) => saveSettings({ rerank })}
      onDone={onDone}
    >
      {choice.names && (
        <ul className="consent-facts">
          <li>
            <strong>
              For every search the assistant makes, the question and up to 40 short sections of your notes, with their names, are sent to {choice.names}, through OpenRouter.
            </strong>{" "}
            One answer can take several searches. It isn’t used when you search yourself, or in Thorough mode.
          </li>
          <NoOthers />
          <li>Each search costs {searchPrice(choice.id)} on your OpenRouter key.</li>
          <SafetyFacts />
        </ul>
      )}
    </Consent>
  );
}

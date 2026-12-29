"use client";

import { useState } from "react";
import { companyName } from "@/app/lib/companies";
import { embeddingModel } from "@/app/lib/embedding-models";
import { anyOf, count } from "@/app/lib/format";
import { meaningIsOn, saveSettings, useSettings } from "@/lib/settings";
import { useMemory } from "@/lib/use-memory";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import type { EngineNotice } from "../shell/EngineNotice";
import { Toggle } from "../ui/controls";
import { BestFirst } from "./BestFirst";
import { MeaningConsent } from "./MeaningConsent";
import { ResultLine, Row } from "./parts";

export function SearchSection({ onAllow }: React.ComponentProps<typeof EngineNotice>) {
  const { vaultId } = useWorkspace();
  const { status, label } = useVault();
  const { memory } = useMemory();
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
      {on && !asking && memory && !meaning.memory && (
        <Row title="Your memory is searched by words" hint={`To find entries by meaning, they have to be sent to ${companies} too. You weren’t asked about that yet.`}>
          <button type="button" className="ghost-sm" onClick={() => setAsking(true)}>
            See what is sent
          </button>
        </Row>
      )}
      {on && status?.state === "error" && <ResultLine result={{ ok: false, text: status.message ?? "Preparing search by meaning stopped. Search by words still works." }} />}
      {asking && <MeaningConsent on={on} onDone={() => setAsking(false)} onAllow={onAllow} />}
      <BestFirst />
    </>
  );
}

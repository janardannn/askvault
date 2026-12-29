"use client";

import { useEffect, useState } from "react";
import { EMBEDDING_MODELS, embeddingCost, embeddingModel } from "@/app/lib/embedding-models";
import { count, money, plural, roughly } from "@/app/lib/format";
import { excludedIn, saveSettings, useSettings } from "@/lib/settings";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { EngineNotice } from "../shell/EngineNotice";
import { Loading } from "../ui/controls";
import { Consent, NoOthers, SafetyFacts, useChoice } from "./consent-parts";
import { ResultLine } from "./parts";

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

/** Says how many notes search by meaning would send, to whom, and what that costs. */
export function MeaningConsent({ on, onDone, ...folder }: { on: boolean; onDone: () => void } & React.ComponentProps<typeof EngineNotice>) {
  const { vaultId } = useWorkspace();
  const { notes, label, status } = useVault();
  const settings = useSettings();
  const chosen = useChoice(settings.meaning, on);
  const choice = { ...chosen, agreed: chosen.agreed && !!settings.meaning.memory }; // an older yes didn't speak of the memory
  const { id, names } = choice;
  const { sizes, failed } = useSizes(excludedIn(settings, vaultId));

  const size = sizes?.[id];
  const ready = !!size?.ready;
  const cost = size && embeddingCost(id, size.tokens);
  const some = ready && !!status && size.sections < status.sections;

  function priceOf(model: string) {
    const s = sizes?.[model];
    if (!s?.ready) return `$${embeddingModel(model)!.price} per million tokens`;
    return s.tokens ? money(embeddingCost(model, s.tokens)!) : "already prepared";
  }

  return (
    <Consent
      title={`Send the notes in ${label} to be prepared?`}
      on={on}
      choice={choice}
      models={EMBEDDING_MODELS}
      priceOf={priceOf}
      what="your notes"
      yes="send my notes"
      ready={ready && !failed}
      onAgree={(meaning) => saveSettings({ meaning: { ...meaning, memory: true } })}
      onDone={onDone}
    >
      {failed ? (
        <ResultLine result={{ ok: false, text: "The size of your vault couldn't be worked out, so there is no price to show. Check the index under Vault, then try again." }} />
      ) : !size ? (
        <Loading label="Working out the size and price" />
      ) : !ready && status?.state === "error" ? (
        <EngineNotice {...folder} />
      ) : !ready ? (
        <Loading label="Still reading your notes. The size and price appear once every note has been read." />
      ) : null}
      {ready && names && !failed && (
        <ul className="consent-facts">
          <li>
            <strong>
              {size.tokens === 0
                ? `Your notes are already prepared with this model, so none of them is sent to ${names} now.`
                : some
                  ? `${plural(size.sections, "section")} of your notes that this model hasn’t prepared yet, about ${count(size.tokens)} tokens, are sent once to ${names}, through OpenRouter.`
                  : `Every note is sent once, with its name, to ${names}, through OpenRouter: ${plural(notes?.length ?? 0, "note")}, about ${count(size.tokens)} tokens.`}
            </strong>{" "}
            After that, only notes you add, change or rename are sent, and each question you ask.
          </li>
          <li>If you have a memory, its entries are sent too, again each time you open askvault.</li>
          <NoOthers />
          {size.tokens > 0 && <li>It costs {typeof cost === "number" ? roughly(cost) : "an unknown amount"} on your OpenRouter key.</li>}
          <SafetyFacts />
          {choice.switching && <li>The old model’s results are no longer used.</li>}
        </ul>
      )}
    </Consent>
  );
}

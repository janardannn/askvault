"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModelOrigin } from "@/app/lib/companies";
import { filterChips } from "@/app/lib/filters";
import { count, plural, price } from "@/app/lib/format";
import { usePrices } from "@/lib/settings";
import type { Thorough } from "@/lib/thorough";
import { useActions } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useThorough } from "@/lib/use-thorough";
import { useWorkspace } from "@/lib/use-workspace";
import { Loading } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { NotesToRead } from "./NotesToRead";
import { Unsure } from "./Unsure";
import { usePlan, type Planned } from "./use-plan";

export interface PlanCardProps {
  /** Of the answer this card is. */
  id: string;
  question: string;
  data: Thorough;
  model: string;
  /** Works out the plan by itself. A question from further up waits until it is asked to. */
  fresh: boolean;
  /** The vault the question was asked about. */
  vaultId?: string;
  /** An answer is being written, which has to end before this question can be sent. */
  busy: boolean;
  onChange: (id: string, data: Thorough) => void;
  /** Whether it was started in another tab. The card then becomes that report. */
  isStarted: (id: string) => Promise<boolean>;
  /** The button that was pressed goes away. */
  onGone: () => void;
  onQuick: () => void;
}

/** The last look before a thorough run, as the answer to the question. Nothing is sent until Start. */
export function PlanCard({ id, question, data, model, fresh, vaultId, busy, onChange, isStarted, onGone, onQuick }: PlanCardProps) {
  const { analysis, vaultId: open } = useWorkspace();
  const { chooseNotes } = useActions();
  const { choosing, slot, isListed } = useThorough();
  const [wanted, setWanted] = useState(fresh && vaultId === open);
  const elsewhere = useIsElsewhere(vaultId);
  const planned = usePlan(question, data, model, wanted);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { plan, error, retry, chosen, tokens, cost, likely, maybe } = planned;
  const prices = usePrices();
  const listed = choosing === id;

  // the list takes room from the chat, which can push this out of sight
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (listed && slot) actions.current?.scrollIntoView?.({ block: "nearest" });
  }, [listed, slot]);

  useEffect(() => {
    if (!plan) return;
    const unclear = !plan.notes.length && plan.maybe?.length;
    announce(
      !unclear && !plan.notes.length
        ? titleOf(planned, data, false)
        : unclear
        ? `It isn’t clear which notes you mean. ${plural(unclear, "note")} listed, ${chosen.length ? `${count(chosen.length)} ticked` : "none ticked yet"}.`
        : `${plural(chosen.length, "note")} to read${prices ? `, ${price(cost)}` : ""}`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per plan, not for every tick
  }, [plan]);

  async function start() {
    if (!plan || !chosen.length || starting) return;
    setStarting(true);
    setProblem(null);
    try {
      if (await isStarted(id)) return;
      const report = await analysis.start({ ...plan, notes: chosen, tokens, estimatedCost: cost });
      announce(`Reading ${plural(chosen.length, "note")}`);
      if (listed) chooseNotes(null);
      onGone();
      onChange(id, { scope: data.scope, report });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "The reading couldn’t start.");
      setStarting(false);
    }
  }

  const quick = (
    <button type="button" className="ghost-sm" disabled={busy || starting} title={busy ? "Wait until the answer is finished" : "Answer from the best matching sections instead"} onClick={onQuick}>
      Answer quickly instead
    </button>
  );
  if (!wanted)
    return (
      <>
        <h3 className="plan-title">{elsewhere ? "Asked about another vault" : "Not started"}</h3>
        <p className="plan-say">{elsewhere ? "Nothing was read for it. You can look for notes in the vault that is open now." : "No note was read for this question yet."}</p>
        <div className="plan-actions">
          <button
            type="button"
            className="ghost-sm"
            onClick={() => {
              setWanted(true);
              onGone();
            }}
          >
            <Icon name="search" size={14} />
            Find the notes
          </button>
        </div>
      </>
    );
  const only = data.scope.kind === "notes" ? [] : filterChips(data.scope.filters ?? {});
  const none = !!plan && !likely.length && !maybe.length;
  return (
    <>
      {only.length > 0 && (
        <p className="msg-scope">
          <Icon name="filter" size={13} />
          Only looking at {only.map((c) => c.label).join(", ")}
        </p>
      )}
      {error ? (
        <>
          <h3 className="plan-title">This can’t be planned right now</h3>
          <p className="plan-say">{error}</p>
        </>
      ) : !plan ? (
        <Loading label={data.scope.kind === "relevant" ? "Finding the notes that look relevant" : "Listing the notes"} />
      ) : (
        <>
          <h3 className="plan-title">{titleOf(planned, data, only.length > 0)}</h3>
          {none ? (
            <p className="plan-say">{data.scope.kind === "relevant" ? "Choose the notes yourself, or ask in other words." : "Nothing matches the filter. Choose other notes."}</p>
          ) : chosen.length ? (
            <>
              <dl className="run-facts">
                <div>
                  <dt>Notes</dt>
                  <dd>{count(chosen.length)}</dd>
                </div>
                <div>
                  <dt>Size</dt>
                  <dd>about {count(tokens)} tokens</dd>
                </div>
                {prices && (
                  <div>
                    <dt>Cost</dt>
                    <dd>{price(cost)}</dd>
                  </div>
                )}
              </dl>
              <Recipient model={plan.model} cost={cost} one={chosen.length === 1} />
            </>
          ) : (
            <p className="plan-say">{likely.length ? "No note is ticked. Choose at least one." : "A name or a date in your question helps. You can also tick the ones that fit."}</p>
          )}
          <Unsure of={plan} />
        </>
      )}
      {problem && (
        <p className="plan-problem" role="alert">
          <Icon name="warning" size={14} />
          {problem}
        </p>
      )}
      {(plan || error) && (
        <div ref={actions} className="plan-actions">
          {error ? (
            <button type="button" className="primary-sm" onClick={retry}>
              Try again
            </button>
          ) : (
            chosen.length > 0 && (
              <button type="button" className="primary-sm" disabled={starting} onClick={() => void start()}>
                {starting ? "Starting" : "Start reading"}
              </button>
            )
          )}
          <button type="button" className={plan && !chosen.length ? "primary-sm" : "ghost-sm"} aria-pressed={listed && isListed} onClick={() => chooseNotes(listed && isListed ? null : id)}>
            <Icon name="filter" size={14} />
            Choose notes
          </button>
          {quick}
        </div>
      )}
      {listed && slot && createPortal(<NotesToRead data={data} planned={planned} starting={starting} problem={problem} onChange={(next) => onChange(id, next)} onStart={() => void start()} />, slot)}
    </>
  );
}

/** Whether that is one of this browser's other vaults. The open one can have another id on another device, so any other id says nothing. */
function useIsElsewhere(vaultId: string | undefined): boolean {
  const { analysis } = useWorkspace();
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (vaultId) void analysis.isOtherVault(vaultId).then((is) => live && setFound(is ? vaultId : null), () => {});
    return () => {
      live = false;
    };
  }, [analysis, vaultId]);
  return found !== null && found === vaultId;
}

function titleOf({ plan, likely, maybe, chosen, untouched }: Planned, { scope }: Thorough, filtered: boolean): string {
  if (!likely.length && !maybe.length) return scope.kind === "relevant" ? "No note seems to be about this" : "No notes to read";
  if (!untouched) return chosen.length ? `${plural(chosen.length, "note")} chosen` : "No notes chosen";
  if (!likely.length) return "It isn’t clear which notes you mean";
  const notes = plural(plan!.notes.length, "note");
  if (scope.kind === "relevant") return `${notes} ${plan!.notes.length === 1 ? "looks" : "look"} relevant`;
  if (scope.kind === "notes") return `${notes} you linked`;
  return filtered ? `${notes} in the filter` : `All ${notes}`;
}

function Recipient({ model, cost, one }: { model: string; cost: number | null; one: boolean }) {
  const origin = useModelOrigin(model);
  const prices = usePrices();
  return (
    <p className="plan-say">
      {one ? "It goes" : "They go"} in full to {origin}
      {cost === null && `${prices ? " The price of this model isn’t known, so there is no estimate in dollars." : ""} The reading stops and asks if it uses 25% more tokens than expected.`}
      {!!cost && " The reading stops and asks if it goes 25% over."}
    </p>
  );
}

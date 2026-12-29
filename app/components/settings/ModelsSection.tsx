"use client";

import { AUTO_FREE, resolveModel } from "@/lib/catalog";
import { EFFORT_NAMES, effortText, type EffortChoice } from "@/lib/effort";
import { saveSettings, useSettings } from "@/lib/settings";
import { useCatalog } from "@/lib/use-catalog";
import { ModelSwitcher } from "../ModelSwitcher";
import { Segmented, Toggle } from "../ui/controls";
import { LearningModel } from "./LearningModel";
import { Row } from "./parts";

/** Enough for a choice that has to fit every model. A chat offers all levels its own model has. */
const LEVELS: EffortChoice[] = ["usual", "none", "low", "medium", "high", "max"];

/** The model for every chat without one of its own. */
export function SharedModel({ modelPref, onModel }: { modelPref: string; onModel: (m: string) => void }) {
  return (
    <div className="set-block">
      <strong>Model for all chats and analyses</strong>
      <ModelSwitcher value={modelPref} onChange={onModel} block />
      <p className="muted">A chat can have a model of its own. Choose it at the top while the chat is open. That chat then keeps it, whatever you choose here.</p>
    </div>
  );
}

/** The same for how long it thinks. */
export function SharedEffort({ modelPref }: { modelPref: string }) {
  const { effort } = useSettings();
  const { best } = useCatalog();
  const model = modelPref === AUTO_FREE ? (best.current ?? AUTO_FREE) : resolveModel(modelPref);
  const levels = LEVELS.includes(effort) ? LEVELS : [...LEVELS, effort];
  return (
    <div className="set-block">
      <strong>Thinking effort for all chats</strong>
      <span className="muted">How long a model thinks before it answers. More helps with hard questions, but takes longer, and thinking is paid like the answer.</span>
      <div>
        <Segmented label="Thinking effort for all chats" value={effort} options={levels.map((id) => ({ id, label: EFFORT_NAMES[id] }))} onChange={(id) => saveSettings({ effort: id })} />
      </div>
      <span className="muted" role="status">
        {effortText(model, effort)}
      </span>
      <p className="muted">A chat can have its own: use the button next to the model at the top. Thorough mode always leaves it to the model.</p>
    </div>
  );
}

export function ModelsSection({ modelPref, onModel }: { modelPref: string; onModel: (m: string) => void }) {
  const { allowTraining, prices } = useSettings();
  return (
    <>
      <h3>Models</h3>
      <SharedModel modelPref={modelPref} onModel={onModel} />
      <SharedEffort modelPref={modelPref} />
      <LearningModel chatPref={modelPref} />
      <Row
        title="Show prices in chats"
        hint={
          prices
            ? "What a question costs before and after you send it, what the whole chat has cost, the price of each model, and what Thorough costs."
            : "Chats only show tokens, also before Thorough starts reading. A reading still stops and asks if it goes 25% over. Prices still show here in Settings."
        }
      >
        <Toggle on={prices} label="Show prices in chats" onChange={(on) => saveSettings({ prices: on })} />
      </Row>
      <Row title="Allow providers that may train on my notes" hint="Off is safer. Some free models only work with this on. It covers answers, analyses, search by meaning and putting the best matches first.">
        <Toggle on={allowTraining} label="Allow providers that may train on my notes" onChange={(on) => saveSettings({ allowTraining: on })} />
      </Row>
    </>
  );
}

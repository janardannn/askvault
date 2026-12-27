"use client";

import { saveSettings, useSettings } from "@/lib/settings";
import { ModelSwitcher } from "../ModelSwitcher";
import { Toggle } from "../ui/controls";
import { Row } from "./parts";

export function ModelsSection({ modelPref, onModel }: { modelPref: string; onModel: (m: string) => void }) {
  const { allowTraining } = useSettings();
  return (
    <>
      <h3>Models</h3>
      <div className="set-block">
        <strong>Model for answers and analyses</strong>
        <ModelSwitcher value={modelPref} onChange={onModel} block />
      </div>
      <Row title="Allow providers that may train on my notes" hint="Off is safer. Some free models only work with this on. It covers answers, analyses, search by meaning and putting the best matches first.">
        <Toggle on={allowTraining} label="Allow providers that may train on my notes" onChange={(on) => saveSettings({ allowTraining: on })} />
      </Row>
    </>
  );
}

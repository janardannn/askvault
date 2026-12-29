"use client";

import { count, finely } from "@/app/lib/format";
import { AUTO_FREE, labelFor, resolveModel } from "@/lib/catalog";
import { estimateTokens } from "@/lib/context";
import { MOST, MOST_FREE } from "@/lib/memory/along";
import { MOST_AT_ONCE } from "@/lib/memory/from-chat";
import { outline } from "@/lib/memory/graph";
import { OUTLINE } from "@/lib/memory/learn";
import { isFree, learningCost, learnsFromOpened, teacherModel } from "@/lib/memory/teacher";
import { BATCH } from "@/lib/memory/teach";
import { learnWith, useSettings } from "@/lib/settings";
import { useCatalog } from "@/lib/use-catalog";
import { useGraph, useMemory } from "@/lib/use-memory";
import { ModelSwitcher } from "../ModelSwitcher";

const LEAVE_IT = "auto:small";
const TYPICAL = 700; // tokens of a question with its answer

/** Which model keeps the memory up to date. The same choice is under Models and under Memory. */
export function LearningModel({ chatPref }: { chatPref: string }) {
  const settings = useSettings();
  const { memory } = settings;
  const { models } = useCatalog();
  const { trouble } = useMemory();
  const graph = useGraph();
  const model = teacherModel(resolveModel(chatPref));
  const known = estimateTokens(outline(graph, OUTLINE).text); // goes along every time
  const cost = learningCost(model, TYPICAL + known);
  const opened = learnsFromOpened(settings) ? MOST / BATCH : 0; // requests
  const most = learningCost(model, (MOST_AT_ONCE + opened * BATCH) / 4 + (1 + opened) * known, 1 + opened);
  const isGone = !!memory.model && memory.model !== AUTO_FREE && models.length > 0 && !models.some((m) => m.id === model);
  return (
    <div className="set-block">
      <strong>Model for learning</strong>
      <ModelSwitcher
        value={memory.model ?? LEAVE_IT}
        onChange={(id) => learnWith(id === LEAVE_IT ? null : id)}
        auto={{ id: LEAVE_IT, label: "askvault chooses", note: "A small, cheap one that is used a lot. With a free model in a chat, that one learns from it, so it costs nothing." }}
        label="Choose a model for learning"
        block
      />
      <p className="muted">
        Keeps your memory up to date. It isn’t the model that answers you.{" "}
        {isFree(model)
          ? `${labelFor(model)} is free, but only so many times a day. So it waits until a chat has been quiet for a minute before it reads what you said there, and reads at most about ${count(MOST_FREE / 6)} words of notes for each answer. A paid model learns at once.`
          : cost !== null && most !== null && `With ${labelFor(model)}, learning costs about ${finely(cost)} for each answer, and at most about ${finely(most)} when many notes were opened for it.`}
      </p>
      {isGone ? (
        <p className="error" role="alert">
          {labelFor(model)} isn’t on OpenRouter any more, so nothing is learned until you choose another one.
        </p>
      ) : (
        trouble && (
          <p className="error" role="alert">
            It couldn’t learn the last time. {trouble}
          </p>
        )
      )}
    </div>
  );
}

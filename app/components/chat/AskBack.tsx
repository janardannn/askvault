"use client";

import { Icon } from "../ui/Icon";

/** A question from the assistant, with answers to pick. Typing one in the message box works too. */
export function AskBack({ question, choices, picked, onPick }: { question: string; choices: string[]; /** What was answered. Undefined while it is open. */ picked?: string; /** Set while it can be answered. */ onPick?: (choice: string) => void }) {
  return (
    <section className="ask-back" aria-label="A question for you">
      <p className="ask-back-question">{question}</p>
      <div className="ask-back-choices">
        {choices.map((c) => (
          <button key={c} type="button" className={`choice ${c === picked ? "picked" : ""}`} disabled={!onPick} onClick={() => onPick?.(c)}>
            {c === picked && <Icon name="check" size={14} />}
            {c}
          </button>
        ))}
        {onPick && (
          <button type="button" className="choice choice-own" onClick={(e) => e.currentTarget.closest(".view")?.querySelector<HTMLElement>(".composer textarea")?.focus()}>
            <Icon name="pencil" size={14} />
            In my own words
          </button>
        )}
      </div>
    </section>
  );
}

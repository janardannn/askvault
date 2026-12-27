"use client";

import { reuseText } from "@/app/lib/reuse-text";
import { AUTO_FREE, labelFor, resolveModel } from "@/lib/catalog";
import { budgetFor, cachedContextLength } from "@/lib/context";
import { CHAT_CHOICES, DEFAULT_SETTINGS, saveSettings, useSettings, type ChatOptions } from "@/lib/settings";
import { fmtTokens } from "@/lib/usage";
import { useCatalog } from "@/lib/use-catalog";
import { Segmented } from "../ui/controls";

const NAMES: Record<string, string> = { off: "Off", short: "Standard", long: "Longer", 0: "All it can hold" };

/** One of the choices a chat has, with what it means right now below it. */
function Choice({ of, title, hint, now }: { of: keyof ChatOptions; title: string; hint: string; now?: string }) {
  const { chat } = useSettings();
  const choices = CHAT_CHOICES[of] as readonly (string | number)[];
  return (
    <div className="set-block">
      <strong>{title}</strong>
      <span className="muted">{hint}</span>
      <div>
        <Segmented
          label={title}
          value={String(chat[of])}
          options={choices.map((c) => ({ id: String(c), label: NAMES[c] ?? (of === "space" ? fmtTokens(Number(c)) : String(c)) }))}
          onChange={(id) => saveSettings((s) => ({ chat: { ...s.chat, [of]: choices.find((c) => String(c) === id) } }))}
        />
      </div>
      {now && (
        <span className="muted" role="status">
          {now}
        </span>
      )}
    </div>
  );
}

/** What a chat may use: how much is reused, looked up and sent. */
export function AdvancedSection({ modelPref }: { modelPref: string }) {
  const { chat } = useSettings();
  const { best } = useCatalog();
  const model = modelPref === AUTO_FREE ? (best.current ?? AUTO_FREE) : resolveModel(modelPref);
  const usual = DEFAULT_SETTINGS.chat;
  const isUsual = (Object.keys(usual) as (keyof ChatOptions)[]).every((k) => chat[k] === usual[k]);
  return (
    <>
      <h3>Advanced</h3>
      <p className="side-note">
        For chats, from your next question. Thorough mode works out its own, and shows the price before it starts.
      </p>
      <Choice
        of="reuse"
        title="Reuse text that was already sent"
        hint="Each step of an answer sends the chat so far again. Many providers charge less for text they still hold, which is called prompt caching. While they hold it, a copy stays with them."
        now={reuseText(model, chat.reuse)}
      />
      <Choice of="steps" title="Steps per answer" hint="How many times the model can be asked before it has to answer. With more it can look further, which takes longer and costs more." />
      <Choice of="matches" title="Sections per search" hint="How many pieces of your notes each search gives the model, unless it asks for another number. Fewer costs less, more misses less." />
      <Choice
        of="space"
        title="Most text sent at once, in tokens"
        hint="When a chat outgrows this, its oldest parts aren't sent any more. On your screen it stays whole."
        now={`With ${labelFor(model)}, that is about ${fmtTokens(budgetFor(cachedContextLength(model), chat.space))} tokens.`}
      />
      {!isUsual && (
        <div className="set-actions">
          <button type="button" className="ghost-sm" onClick={() => saveSettings({ chat: usual })}>
            Back to the usual settings
          </button>
        </div>
      )}
    </>
  );
}

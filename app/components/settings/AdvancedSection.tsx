"use client";

import { money } from "@/app/lib/format";
import { reuseText } from "@/app/lib/reuse-text";
import { AUTO_FREE, findModel, labelFor, resolveModel } from "@/lib/catalog";
import { budgetFor, cachedContextLength } from "@/lib/context";
import { CHAT_CHOICES, DEFAULT_SETTINGS, saveSettings, useSettings, type ChatOptions } from "@/lib/settings";
import { fmtTokens } from "@/lib/usage";
import { useCatalog } from "@/lib/use-catalog";
import { WEB_PRICE } from "@/lib/web-search";
import { Segmented } from "../ui/controls";

const NAMES: Record<string, string> = { off: "Off", short: "Standard", long: "Longer" };
const nameOf = (of: keyof ChatOptions, choice: string | number) => {
  if (of !== "space" && of !== "length") return NAMES[choice] ?? String(choice);
  return choice ? `${Number(choice) / 1000}k` : of === "space" ? "All it can hold" : "No limit";
};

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
          options={choices.map((c) => ({ id: String(c), label: nameOf(of, c) }))}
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

/** What a chat may use: how much is reused, looked up and sent. The examples are for the model of the chat in front. */
export function AdvancedSection({ chatPref }: { chatPref: string }) {
  const { chat, prices } = useSettings();
  const { best } = useCatalog();
  const model = chatPref === AUTO_FREE ? (best.current ?? AUTO_FREE) : resolveModel(chatPref);
  const longest = findModel(model)?.longest;
  const usual = DEFAULT_SETTINGS.chat;
  const isUsual = (Object.keys(usual) as (keyof ChatOptions)[]).every((k) => chat[k] === usual[k]);
  return (
    <>
      <h3>Advanced</h3>
      <p className="side-note">
        For chats, from your next question. Thorough mode works out its own{prices && ", and shows the price before it starts"}.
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
        of="searches"
        title="Web searches per answer"
        hint="Only counts while Web is on. More lets the model look into more sides of a question."
        now={`About ${money(chat.searches * WEB_PRICE)} for one answer when it uses all ${chat.searches}, on top of the model’s own price.`}
      />
      <Choice
        of="space"
        title="Most text sent at once, in tokens"
        hint="When a chat outgrows this, its oldest parts aren't sent any more. On your screen it stays whole."
        now={`With ${labelFor(model)}, that is about ${fmtTokens(budgetFor(cachedContextLength(model), chat.space))} tokens.`}
      />
      <Choice
        of="length"
        title="Longest answer, in tokens"
        hint="Where the model has to stop, even in the middle of a sentence. 1,000 tokens are about 750 words. Thinking counts too, so a low limit and a high effort can leave no room for the answer."
        now={longest ? `${labelFor(model)} can write about ${fmtTokens(longest)} tokens at most.` : undefined}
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

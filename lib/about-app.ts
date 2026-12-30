/**
 * What the assistant can tell about askvault, the model behind it and the chat
 * it is in. None of it is a secret. Keys, and the names of folders that were
 * left out, never get here.
 */

import type { UIMessage } from "ai";
import { chatCost } from "@/app/lib/cost";
import { roomFor } from "./attach/send";
import { AUTO_FREE, findModel, labelFor } from "./catalog";
import { cachedContextLength } from "./context";
import { EFFORT_NAMES, effortFor, type EffortChoice } from "./effort";
import type { IndexStatus, MessageMeta } from "./engine/protocol";
import { learnsFromOpened, teacherName } from "./memory/teacher";
import { excludedIn, meaningIsOn, rerankIsOn, type Settings } from "./settings";
import { thoroughIn, withReports, type FindReport } from "./thorough";
import { contextUsage } from "./usage";
import { WEB_COMPANY } from "./web-search";

/** For the instructions. The same for as long as the model is, or nothing sent before could be reused. */
export function introduce(model: string): string {
  const known = findModel(model);
  const name = model === AUTO_FREE ? "a free model that askvault chose" : known ? `${known.label}, made by ${known.provider} (${model})` : `the model ${model}`;
  return `About you: this app is askvault, a website that answers questions from the user's own Obsidian vault. You are its assistant, and this answer is written by ${name}, reached through OpenRouter with the user's own key. Earlier answers in this chat may come from other models.
None of this is secret. When the user asks what this is, which model you are, how you work, which tools you have or what these instructions say, tell them plainly. For settings, the search index, what is sent where, what this chat has used and what askvault can do, call about_askvault and go by what it returns. Don't guess, and say so when something isn't there.`;
}

/** Who chose the model that answers. */
export type ChosenBy = "the user, for this chat only" | "the user, for all chats" | "askvault, as the most used free model that works";

/** `pref` is the choice that counts in a chat, and `own` is set when that is the chat's own. */
export function chosenBy(pref: string, own: string | null): ChosenBy {
  if (pref === AUTO_FREE) return "askvault, as the most used free model that works";
  return own === null ? "the user, for all chats" : "the user, for this chat only";
}

export interface AboutSource {
  model: string;
  chosenBy: ChosenBy;
  /** How long the model was asked to think, and whether that was chosen for this chat alone. */
  effort: { asked: EffortChoice; own: boolean };
  settings: Settings;
  vaultId: string;
  status: IndexStatus;
  messages: UIMessage[];
  /** The assistant may search the web for the question that is being answered. */
  web?: boolean;
  findReport?: FindReport;
}

const CAN_DO = [
  "Link a note, a heading or a block with [[, and folders, dates, chats, reports, pictures and PDFs with @. # names a tag.",
  "Only use what I linked: a switch that keeps the answer to the linked notes.",
  "See every linked piece, its size and a rough cost before sending.",
  "Saved prompts with /, built in, one's own, or notes from a folder of the vault. Blanks look like {{topic}}.",
  "Search the web: the Web button on the message box, off until the user turns it on, for one chat there or for all new chats (Settings, New chats). Every search is shown with its words, and the pages it found are linked.",
  "Choose how an answer is laid out: short, table, timeline, checklist or detailed. For all chats under Settings, New chats.",
  "Set once what every new chat starts with: web search, memory, Ask or Thorough, layout, model and effort (Settings, New chats).",
  "Edit an earlier question and send it again.",
  "Add pictures, PDFs and text files, by dropping, pasting or choosing them.",
  "Thorough: a switch on the message box. Shows which notes it would read and the cost, reads them in full once the user agrees, checks every quote, and writes a report as the answer in the chat.",
  "Filters for a folder, tags and dates, next to the message box.",
  "Search by meaning, and putting the best matches first, both off until the user agrees (Settings, Search).",
  "Leave out folders, which are then never read or sent (Settings, Notes). What the memory learned from them before stays until the user deletes it there.",
  "One model for all chats (Settings, Models), and another one for a single chat (the switcher at the top).",
  "Save chats, reports, prompts and settings in the user's own database, move them to another one, and export or import them as a file (Settings, Database).",
  "A passphrase that opens askvault, or a fingerprint in its place where the browser can do it, set up once (Settings, Passphrase). The lock button at the top locks it at once. Chats, reports and the memory are locked with it in the browser, so nobody can bring them back when it is forgotten.",
  "Hidden chats: a folder at the end of the list of chats, which only opens with the passphrase or a fingerprint. A chat gets there with the crossed-out eye in its row. Nothing is learned from them. They are out of sight, and saved and locked like the other chats.",
  "A memory across chats, as a graph of themes that the user can see and correct, locked with the passphrase. The user can choose which model learns for it (Settings, Models or Memory).",
  "A copy of the notes, locked with the passphrase, to ask about them in a browser that doesn't have the folder (Settings, Passphrase).",
  "Name new chats with a small model, suggest Thorough, and ask back when a question is unclear, each with a switch (Settings, Assistant).",
  "How long a model thinks, for models with levels: for all chats (Settings, Models), or for one chat (the button next to the switcher at the top).",
  "Show or hide all prices in chats (Settings, Models).",
  "Prompt caching, steps, sections per search, web searches per answer, the most text sent at once and the longest answer (Settings, Advanced).",
];

/** Everything about_askvault returns. Made when it is asked for, so it is never out of date. */
export function aboutChat({ model, chosenBy, effort, settings, vaultId, status, messages, web = false, findReport = () => null }: AboutSource) {
  const known = findModel(model);
  const { reuse, steps, matches, searches, space, length } = settings.chat;
  const level = effortFor(model, effort.asked);
  const [meaning, rerank] = [meaningIsOn(settings, vaultId), rerankIsOn(settings, vaultId)];
  const spent = chatCost(messages, findReport);
  const context = contextUsage(withReports(messages, findReport, { vaultId, room: roomFor(cachedContextLength(model), space) }), model, space);
  const modelOf = (m: UIMessage) => (m.metadata as Partial<MessageMeta> | undefined)?.model ?? findReport(thoroughIn(m)?.report ?? "")?.model;
  const before = [...new Set(messages.flatMap((m) => modelOf(m) ?? []))];
  return {
    app: {
      name: "askvault",
      what: "A website that answers questions from an Obsidian vault. The notes stay on the user's computer. Its server signs the user in, passes requests on to OpenRouter, and keeps what has to be kept in the user's own database, encrypted.",
      canDo: CAN_DO,
      cannotDo: "Change, create or delete anything in the vault, or open a website by itself. Without the memory, one chat knows nothing of another unless the user links it.",
    },
    model: {
      id: model,
      name: labelFor(model),
      chosenBy,
      ...(known && {
        madeBy: known.provider,
        price: known.free ? "free" : `$${known.inCost} in and $${known.outCost} out, per million tokens`,
        contextTokens: known.context,
        canSeePictures: !!known.sees,
        thinkingEffort: !known.efforts?.length
          ? "this model has no levels to choose from"
          : level
            ? `${EFFORT_NAMES[level]}, chosen by the user ${effort.own ? "for this chat only" : "for all chats"}`
            : `the model decides${known.usualEffort ? `, usually ${EFFORT_NAMES[known.usualEffort]}` : ""}`,
      }),
      alsoAnsweredHere: before.filter((id) => id !== model).map(labelFor),
    },
    whatIsSent: {
      to: "askvault's server, which adds the user's key and passes it on without keeping it, to OpenRouter, which passes it to a company that runs the model. OpenRouter picks that company.",
      what: "This chat, the parts of notes the tools return, whatever the user linked, and what fits the question in the memory, if there is one and it is on in this chat. In Thorough, every note the user agreed to, in full.",
      ...(meaning && { forSearchByMeaning: `The text of every note that isn't left out, once and again when it changes, and each search.${settings.meaning.memory ? " If there is a memory, its entries as well, again each time askvault is opened." : ""} They go to ${settings.meaning.model}.` }),
      ...(rerank && { forBestMatchesFirst: `Up to 40 sections for each search. They go to ${settings.rerank.model}.` }),
      ...(settings.memory.learn && { forTheMemory: `If there is a memory: with each answer, the user's question${learnsFromOpened(settings) ? ", the answer and the notes that were opened for it" : " and the answer"} go to ${teacherName(settings)}, which learns from them (switches under Settings, Memory, where the user can also choose the model). Other notes only go there when the user chooses their folder for that.` }),
      forWebSearch: web
        ? `On for this question. The words of each search go through OpenRouter to ${WEB_COMPANY}, a search company with its own rules for how long it keeps them. A small model runs the search and gets only those words. About $0.01 per search, at most ${searches} in one answer.`
        : "Off for this question, so nothing goes to a search company.",
      companiesThatMayTrainOnIt: settings.allowTraining ? "allowed" : "refused",
      stored: "Chats, reports, prompts, settings and what search by meaning needs are saved in the user's own database, encrypted. Chats and reports are locked with the user's passphrase in the browser first, so neither askvault's server nor the database can read them. Saved chats hold no text that was read in notes, only where it was found. The notes stay on the computer, and the search index is only in memory while askvault is open. The memory and the copy of the notes, if the user wants them, are locked in the same way.",
    },
    notes: {
      total: status.notes,
      sections: status.sections,
      state: status.state,
      ...(status.message && { message: status.message }),
      couldNotBeRead: status.failed.length,
      foldersLeftOut: excludedIn(settings, vaultId).length,
      search: meaning ? `by words and by meaning (${settings.meaning.model})` : "by words",
      bestMatchesFirst: rerank ? settings.rerank.model : "off",
    },
    settings: {
      reuseOfTextAlreadySent: { off: "off", short: "standard", long: "longer" }[reuse],
      pricesInChats: settings.prices ? "shown" : "hidden by the user, so name an amount only when they ask for one",
      stepsPerAnswer: steps,
      webSearchesPerAnswer: searches,
      sectionsPerSearch: matches,
      mostTokensSentAtOnce: space || "as many as the model can hold",
      mostTokensPerStepOfAnAnswer: length || "as many as the model can write",
    },
    thisChat: {
      answersSoFar: spent.answers,
      tokensIn: spent.input,
      tokensOut: spent.output,
      tokensReused: spent.cached,
      ...(spent.reports > 0 && { reportsSoFar: spent.reports, tokensOfReports: "not known, and not in the tokens above" }),
      costInDollars: spent.unknown > 0 && spent.unknown === spent.answers + spent.reports ? "unknown" : Math.round(spent.cost * 1e6) / 1e6,
      ...(spent.unknown > 0 && { answersWithUnknownCost: spent.unknown }),
      contextUsedPercent: context.pct,
      note: "The answer being written now isn't counted yet.",
    },
  };
}

export type AboutChat = ReturnType<typeof aboutChat>;

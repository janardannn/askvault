"use client";

import { useCallback, useMemo } from "react";
import type { Engine } from "./engine/protocol";
import { LONGEST_PROMPT, ownPrompts, promptsIn, shownBuiltIn, useSavedPrompts, withoutProperties, type Prompt } from "./prompts";
import { excludedIn, getSettings, promptFolderIn, useSettings } from "./settings";
import { useVault } from "./use-vault";
import { useWorkspace } from "./use-workspace";
import { isLeftOut } from "./vault-browser";

/** The notes in the chosen folder. Stays the same list until one of them changes its name or place. */
export function useVaultPrompts(): Prompt[] {
  const { vaultId } = useWorkspace();
  const { notes } = useVault();
  const settings = useSettings();
  const folder = promptFolderIn(settings, vaultId);
  const excluded = excludedIn(settings, vaultId);
  // the notes are listed again after every check of the vault, also when nothing in it changed
  const found = useMemo(() => JSON.stringify(folder && notes ? promptsIn(folder, notes, excluded) : []), [folder, notes, excluded]);
  return useMemo(() => JSON.parse(found) as Prompt[], [found]);
}

/** Every prompt, the person's own first. Ones from the vault come once their notes are listed; `textOf` reads one. */
export function usePrompts(): { prompts: Prompt[]; textOf: (p: Prompt) => Promise<string> } {
  const { engine, vaultId } = useWorkspace();
  const saved = useSavedPrompts();
  const vault = useVaultPrompts();
  const prompts = useMemo(() => [...ownPrompts(saved), ...vault, ...shownBuiltIn(saved)], [saved, vault]);
  const textOf = useCallback(async (p: Prompt) => (p.path === undefined ? p.text : readPrompt(engine, vaultId, p.name, p.path)), [engine, vaultId]);
  return useMemo(() => ({ prompts, textOf }), [prompts, textOf]);
}

/** Throws an error written for the person when the note can't be used. */
async function readPrompt(engine: Engine, vaultId: string, name: string, path: string): Promise<string> {
  // the folder may have been left out a moment ago, before the engine knows
  if (isLeftOut(path, excludedIn(getSettings(), vaultId))) throw new Error(`"${name}" is in a folder you left out, so it can't be used as a prompt.`);
  const first = await engine.readNote(path);
  let note = first.content;
  for (let page = 2; page <= first.pages && note.length <= 2 * LONGEST_PROMPT; page++) {
    const next = await engine.readNote(path, { page });
    // the note was edited in between, so these pages don't belong together
    if (next.modifiedAt !== first.modifiedAt) return readPrompt(engine, vaultId, name, path);
    note += next.content;
  }
  const text = withoutProperties(note);
  if (!text) throw new Error(`"${name}" is empty. Write the prompt in that note first.`);
  if (text.length > LONGEST_PROMPT) throw new Error(`"${name}" is too long for a prompt. Make the note shorter, or link it in your question with [[.`);
  return text;
}

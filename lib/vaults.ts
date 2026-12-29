/**
 * Tells which vault a folder is. The same notes can be opened on several
 * computers and in browsers that can't keep a folder, so it goes by the names of
 * the notes. This only decides: nothing here is saved or read.
 */

import { hashText } from "./engine/indexer";
import { excludedIn, hasFollowed, type Settings } from "./settings";
import { isLeftOut, isSameName } from "./vault-browser";

export interface KnownVault {
  id: string;
  name: string;
  notes: number;
  /** Fingerprints of up to 300 paths, which say nothing about the notes. */
  sample: string[];
  openedAt: number;
}

const SAMPLE = 300;
/** With fewer notes, a few names in common can be chance. */
const FEW = 20;
const SAME = 0.6;
const SAME_WITH_ANOTHER_NAME = 0.9;
const RELATED = 0.05;

const printOf = (path: string) => hashText(path.normalize("NFC").toLowerCase());

/** Always the same ones for the same paths, and nearly the same after a few notes came or went. */
export const sampleOf = (paths: string[]): string[] => paths.map(printOf).sort().slice(0, SAMPLE);

const shareOf = ({ sample }: KnownVault, prints: Set<string>) => (sample.length ? sample.filter((p) => prints.has(p)).length / sample.length : 0);

export function recognise(name: string, paths: string[], known: KnownVault[]): { same: KnownVault } | { ask: KnownVault[] } | { new: true } {
  const prints = new Set(paths.map(printOf));
  const same: KnownVault[] = [];
  const ask: KnownVault[] = [];
  for (const vault of known) {
    const share = shareOf(vault, prints);
    const isNamed = isSameName(vault.name, name);
    if (Math.min(vault.notes, paths.length) < FEW) {
      if (isNamed || share >= SAME_WITH_ANOTHER_NAME) ask.push(vault);
    } else if (share >= (isNamed ? SAME : SAME_WITH_ANOTHER_NAME)) same.push(vault);
    else if (isNamed && share >= RELATED) ask.push(vault);
  }
  const named = same.filter((v) => isSameName(v.name, name));
  const best = named.length ? named : same;
  if (best.length === 1) return { same: best[0] };
  const maybe = best.length ? best : ask;
  return maybe.length ? { ask: maybe.sort((a, b) => b.openedAt - a.openedAt) } : { new: true };
}

/** `isCertain` is false when the folder could still turn out to be another vault. */
export type Decision = { id: string; isCertain: boolean } | { ask: KnownVault[] } | { new: true };

/**
 * `linked` is the vault that this very folder was opened as in this browser. That
 * settles a doubt, but not against the notes: another vault may have taken its place.
 * `paths` is null when they couldn't be listed.
 */
export function decide(name: string, paths: string[] | null, known: KnownVault[], linked: string | null): Decision {
  const byName = known.filter((v) => isSameName(v.name, name));
  const found = paths ? recognise(name, paths, known) : byName.length ? { ask: byName } : { new: true as const };
  if (!linked) return "same" in found ? { id: found.same.id, isCertain: true } : found;
  if ("same" in found) {
    if (found.same.id === linked) return { id: linked, isCertain: true };
    return { ask: [found.same, ...known.filter((v) => v.id === linked)] };
  }
  return { id: linked, isCertain: "ask" in found && paths !== null && found.ask.some((v) => v.id === linked) };
}

export interface OpenedFolder {
  /** Null for a vault that is new. */
  id: string | null;
  name: string;
  paths: string[] | null;
  isCertain: boolean;
  /** Which vault it is was asked, and nobody answered. */
  inDoubt?: boolean;
  has: (folder: string) => Promise<boolean>;
}

/**
 * Folders that are left out of other vaults and have to stay out of this one. It may
 * be one of those that was renamed, copied or opened on another computer, and
 * nobody can look at them from here. One folder too many only needs a click. One
 * too few would be sent.
 */
export async function leftOutElsewhere(here: OpenedFolder, known: KnownVault[], settings: Settings): Promise<{ from: string; folder: string }[]> {
  const prints = new Set((here.paths ?? []).map(printOf));
  const found: { from: string; folder: string }[] = [];
  for (const from of Object.keys(settings.excluded)) {
    if (from === here.id || from === "*") continue;
    const other = known.find((v) => v.id === from);
    const isRelated = !other || !here.paths || isSameName(other.name, here.name) || shareOf(other, prints) >= RELATED;
    if (here.isCertain && !isRelated) continue;
    for (const folder of excludedIn(settings, from)) {
      if (here.id && hasFollowed(settings, here.id, from, folder)) continue;
      // a new vault may still be on its way here, and the folder comes later
      if (here.inDoubt || (!here.id && isRelated) || (await here.has(folder))) found.push({ from, folder });
    }
  }
  return found;
}

/** What to save about a vault that is open. Folders that are left out aren't part of it. */
export function describeVault(id: string, name: string, paths: string[], excluded: string[], now = Date.now()): KnownVault {
  const visible = paths.filter((path) => !isLeftOut(path, excluded));
  return { id, name, notes: visible.length, sample: sampleOf(visible), openedAt: now };
}

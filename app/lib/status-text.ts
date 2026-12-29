import { CHOOSE_AGAIN } from "@/lib/engine/errors";
import type { IndexStatus } from "@/lib/engine/protocol";
import type { SettingsSection } from "@/lib/use-actions";
import { ago, count, plural, timeOrDay } from "./format";

export interface StatusText {
  text: string;
  /** For the top bar, where a whole sentence doesn't fit. */
  short?: string;
  tone: "ok" | "busy" | "warn" | "bad";
}

const SHORT: Record<NonNullable<IndexStatus["problem"]>, string> = {
  folder: "Can't read the folder",
  key: "Key rejected",
  credit: "Out of credit",
  provider: "Search by meaning stopped",
  network: "No connection",
  other: "Not up to date",
};

/** Where the notes come from, when that isn't a folder that this browser can look into again. */
export type Instead = { copy: number } | { chosen: number } | "no notes" | null;

export function describeStatus(s: IndexStatus | null, instead: Instead = null): StatusText {
  if (instead === "no notes") return { text: "No notes open here", tone: "warn" };
  if (!s) return { text: "Opening your notes", tone: "busy" };
  const progress = s.total ? ` ${count(s.done ?? 0)} of ${count(s.total)}` : " your notes";
  switch (s.state) {
    case "indexing":
      return { text: `Reading${progress}`, tone: "busy" };
    case "embedding":
      return { text: `Preparing search by meaning${s.total ? `,${progress}` : ""}`, tone: "busy" };
    case "error":
      return { text: s.message ?? "Your notes couldn't be read", short: SHORT[s.problem ?? "other"], tone: "bad" };
    default:
      if (s.changed?.length) return { text: `${plural(s.notes, "note")}, ${count(s.changed.length)} changed since. ${CHOOSE_AGAIN}`, short: `${count(s.changed.length)} changed since`, tone: "warn" };
      return s.failed.length
        ? { text: `${plural(s.notes, "note")}, ${count(s.failed.length)} couldn't be read`, tone: "warn" }
        : instead
          ? "copy" in instead
            ? { text: `${plural(s.notes, "note")}, saved ${ago(instead.copy)}`, tone: "warn" }
            : { text: `${plural(s.notes, "note")}, folder from ${timeOrDay(instead.chosen)}`, short: plural(s.notes, "note"), tone: "ok" }
          : { text: `${plural(s.notes, "note")}, up to date`, tone: "ok" };
  }
}

/** While every note is being read once, which a step that looks something up waits for. Null at any other time. */
export function waitingFor(s: IndexStatus | null): string | null {
  if (!s || s.updatedAt !== null || s.state === "error") return null;
  return `Waiting for your notes to be read${s.total ? `, ${count(s.done ?? 0)} of ${count(s.total)} so far` : ""}`;
}

/** Where the thing that's wrong can be put right. */
export function settingsForStatus(s: IndexStatus | null): SettingsSection {
  if (s?.state !== "error") return "vault";
  if (s.problem === "key" || s.problem === "credit") return "key";
  return s.problem === "provider" ? "search" : "vault";
}

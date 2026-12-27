import type { IndexStatus } from "@/lib/engine/protocol";
import { count, plural } from "./format";

export interface StatusText {
  text: string;
  tone: "ok" | "busy" | "warn" | "bad";
}

export function describeStatus(s: IndexStatus | null): StatusText {
  if (!s) return { text: "Opening your notes", tone: "busy" };
  const progress = s.total ? ` ${count(s.done ?? 0)} of ${count(s.total)}` : " your notes";
  switch (s.state) {
    case "indexing":
      return { text: `Reading${progress}`, tone: "busy" };
    case "embedding":
      return { text: `Preparing search by meaning${s.total ? `,${progress}` : ""}`, tone: "busy" };
    case "blocked":
      return { text: "Open in another tab", tone: "warn" };
    case "error":
      return { text: s.message ?? "Your notes couldn't be read", tone: "bad" };
    default:
      return s.failed.length
        ? { text: `${plural(s.notes, "note")}, ${count(s.failed.length)} couldn't be read`, tone: "warn" }
        : { text: `${plural(s.notes, "note")}, up to date`, tone: "ok" };
  }
}

/** How an answer should be laid out, chosen for one question. */

import type { AnswerFormat } from "./types";

export interface FormatChoice {
  id: AnswerFormat;
  label: string;
  hint: string;
  /** Added to the question. */
  instruction: string;
}

export const FORMATS: FormatChoice[] = [
  { id: "short", label: "Short", hint: "A few sentences", instruction: "Answer in at most three sentences." },
  { id: "table", label: "Table", hint: "Compare side by side", instruction: "Lay the answer out as a Markdown table, with the note behind each row." },
  { id: "timeline", label: "Timeline", hint: "What happened when", instruction: "Lay the answer out as a timeline, oldest first, with the date and the note behind each entry." },
  { id: "checklist", label: "Checklist", hint: "Things to do", instruction: "Lay the answer out as a Markdown checklist (- [ ] item), with the note behind each item." },
  { id: "detailed", label: "Detailed", hint: "A longer answer with headings", instruction: "Answer in depth, with headings, and cover what the notes say from more than one side." },
];

export const formatOf = (id: string | undefined) => FORMATS.find((f) => f.id === id);

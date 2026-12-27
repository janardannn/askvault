/** A report as one Markdown file, with every quote behind it. */

import { labelFor } from "../catalog";
import { defang, whereIs } from "./citations";
import type { Report } from "./types";

const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB"); // DD/MM/YYYY

export function exportMarkdown(report: Report): string {
  const findings = report.notes.flatMap((n) => n.findings);
  const blocks = [
    `# ${defang(report.title)}`,
    [
      `- Question: ${defang(report.question)}`,
      `- Vault: ${defang(report.vaultLabel)}`,
      `- Date: ${day(report.updatedAt)}`,
      `- Model: ${labelFor(report.model)}`,
    ].join("\n"),
    report.markdown || "This report isn't finished yet.",
  ];
  if (findings.length)
    blocks.push(
      "## Quotes from the notes",
      ...findings.map((f) => `${defang(f.claim)} (${whereIs(f)})\n\n> ${defang(f.quote)}`),
    );
  return blocks.join("\n\n") + "\n";
}

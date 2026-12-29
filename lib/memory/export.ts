/** The memory as a Markdown file, for reading and for keeping. */

import { childrenOf, type Graph, type MemoryNode } from "./graph";

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

export function asMarkdown(graph: Graph): string {
  const lines = ["# What askvault remembers", ""];
  const walk = (n: MemoryNode, depth: number) => {
    const below = childrenOf(graph, n.id).sort((a, b) => b.at - a.at);
    const links = n.links.flatMap((id) => (graph.nodes[id] ? `[[${graph.nodes[id].title}]]` : []));
    const about = [n.sure === "said" ? "you said so" : "concluded", day(n.at), ...(links.length ? [`linked with ${links.join(", ")}`] : [])].join(", ");
    if (n.kind === "theme") lines.push(`## ${n.title}`, "", ...(n.text ? [n.text, ""] : []));
    else lines.push(`${"  ".repeat(depth - 1)}- **${n.title}**${n.text ? `: ${n.text.replace(/\s*\n\s*/g, " ")}` : ""} (${about})`);
    for (const child of below) walk(child, depth + 1);
    if (n.kind === "theme" && below.length) lines.push("");
  };
  for (const theme of childrenOf(graph, null).sort((a, b) => a.title.localeCompare(b.title))) walk(theme, 0);
  return `${lines.join("\n").trimEnd()}\n`;
}

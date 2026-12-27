import { expect, test } from "vitest";
import { findDate, parseNote } from "@/lib/engine/parse";

/** Whatever the splitting did, each section must be exactly the lines it claims. */
function check(raw: string) {
  const note = parseNote("a.md", raw);
  const lines = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n");
  for (const s of note.sections) {
    const claimed = lines.slice(s.startLine - 1, s.endLine).join("\n");
    if (s.startLine === s.endLine) expect(claimed).toContain(s.text);
    else expect(s.text).toBe(claimed);
  }
  const covered = new Set(note.sections.flatMap((s) => range(s.startLine, s.endLine)));
  lines.forEach((l, i) => l.trim() && expect(covered, `line ${i + 1}: ${l}`).toContain(i + 1));
  return note;
}
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const words = (n: number, word = "word") => Array.from({ length: n }, (_, i) => word + i).join(" ");
const headings = (raw: string) => check(raw).sections.map((s) => s.heading);

test("reads tags, dates and links from frontmatter and text", () => {
  const note = parseNote(
    "Work/Plan.md",
    `---
tags: [Project/Alpha, "deep work"]
created: 2024-03-05T09:30:00
up: "[[Home]]"
---
# The plan
Talk to [[People/Anna|Anna]] about #budget and ![[Diagram#Part 2]].
See https://example.com/page#anchor and [site](https://x.com/#top), issue #123, [local](Notes/Other%20one.md).
\`#notatag [[Not a link]]\`
\`\`\`
#alsonot [[Nope]]
\`\`\`
`,
  );
  expect(note.title).toBe("The plan");
  expect(note.date).toBe("2024-03-05");
  expect(note.tags.sort()).toEqual(["budget", "deep", "project/alpha", "work"]);
  expect(note.links.sort()).toEqual(["diagram", "home", "notes/other one", "people/anna"]);
});

test("tags can be a plain string or a dashed list, with or without #", () => {
  expect(parseNote("a.md", "---\ntags: one, #two\n---\nx").tags).toEqual(["one", "two"]);
  expect(parseNote("a.md", "---\nTags:\n  - one\n  - '#two'\ntitle: x\n---\nx").tags).toEqual(["one", "two"]);
});

test("dates come from frontmatter, then the filename, and nonsense is ignored", () => {
  expect(parseNote("2023-01-02 standup.md", "---\ndate: 2024-05-06\n---\n").date).toBe("2024-05-06");
  expect(parseNote("Daily/2023-01-02 standup.md", "text").date).toBe("2023-01-02");
  expect(parseNote("Plans.md", "text about 2023-01-02").date).toBeNull();
  expect(findDate("202403051230 idea")).toBe("2024-03-05");
  expect(findDate("Friday, March 5th 2024")).toBe("2024-03-05");
  expect(findDate("5 Mar 2024")).toBe("2024-03-05");
  expect(findDate("25/12/2023")).toBe("2023-12-25");
  expect(findDate("12/25/2023")).toBe("2023-12-25");
  expect(findDate("2024-02-31")).toBeNull();
  expect(findDate("version 20241399")).toBeNull();
});

test("the title is the only H1, otherwise the filename", () => {
  expect(parseNote("x/Name.md", "intro\n# Real title #\ntext").title).toBe("Real title");
  expect(parseNote("x/Name.md", "## Sub\ntext").title).toBe("Name");
  expect(parseNote("x/Name.md", "---\na: b\n---\n\n# Real title\n\n## Sub\ntext").title).toBe("Real title");
  expect(parseNote("x/2024-01-01.md", "# Tasks\na\n# Log\nb").title).toBe("2024-01-01");
});

test("splits by heading and keeps the heading trail", () => {
  const long = words(180);
  const note = check(`intro ${long}\n\n# Project\n${long}\n## Decisions\n${long}\n### Later\n${long}\n## Risks\n${long}`);
  expect(note.sections.map((s) => s.heading)).toEqual([
    "", "Project", "Project > Decisions", "Project > Decisions > Later", "Project > Risks",
  ]);
  expect(note.sections[2].startLine).toBe(5);
});

test("tiny neighbours merge only under a heading they share", () => {
  expect(headings("# Trip\n## Pack\nsocks\n## Book\ntrain\n# Other\n## Eat\nsoup")).toEqual(["Trip", "Other > Eat"]);
  expect(headings("## Morning\nrun\n## Evening\nread")).toEqual(["Morning", "Evening"]);
  // B1 and C belong to different parents
  expect(headings(`# A\n${words(180)}\n## B\n${words(180)}\n### B1\nx\n## C\ny`)).toEqual(["A", "A > B", "A > B > B1", "A > C"]);
});

test("a hash inside a code block is not a heading", () => {
  expect(headings("# Setup\n```sh\n# install\nnpm i\n```\n~~~\n# still code\n```\n# still\n~~~\ndone")).toEqual(["Setup"]);
  expect(headings("# Setup\n> ```\n> # quoted\n> ```\ndone")).toEqual(["Setup"]);
});

test("odd notes are kept whole", () => {
  expect(parseNote("Empty.md", "").sections).toMatchObject([{ heading: "", startLine: 1, endLine: 1, text: "" }]);
  expect(parseNote("Blank.md", "\n\n  \n").sections).toHaveLength(1);
  expect(check("just text\nand more").sections).toMatchObject([{ heading: "", startLine: 1, endLine: 2 }]);
  // nothing closes it, so it is ordinary text and the heading still counts
  const unclosed = check("---\ntags: x\n# Heading\nbody");
  expect(unclosed.tags).toEqual([]);
  expect(unclosed.sections.map((s) => s.heading)).toContain("Heading");
  // an unclosed code block runs to the end, as Obsidian shows it
  expect(headings("# A\n```\n# not a heading\nend")).toEqual(["A"]);
  expect(check("---\ntags: x\n---").sections).toHaveLength(1);
});

test("frontmatter stays with the first section instead of becoming its own", () => {
  const note = check("---\nstatus: done\n---\n\n# Title\nbody");
  expect(note.sections).toMatchObject([{ heading: "Title", startLine: 1, endLine: 6 }]);
});

test("Windows line endings give the same lines and headings", () => {
  const unix = "---\ntags: a\ndate: 2024-01-02\n---\n# One\ntext #b\n\n## Two\nmore\n";
  const windows = parseNote("a.md", unix.replace(/\n/g, "\r\n"));
  expect(windows).toEqual(parseNote("a.md", unix));
  expect(windows.tags).toEqual(["a", "b"]);
});

test("long sections split at paragraph ends with a small overlap", () => {
  const paragraphs = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}. ${words(30, "p" + i + "x")}\nShort tail ${i}.`);
  const note = check("# Long\n\n" + paragraphs.join("\n\n"));
  expect(note.sections.length).toBeGreaterThan(3);
  note.sections.forEach((s, i) => {
    expect(s.tokens).toBeLessThanOrEqual(520);
    if (i < note.sections.length - 1) expect(s.tokens).toBeGreaterThan(200);
    expect(s.text).toMatch(/Short tail \d+\.$/);
    if (i) expect(s.startLine).toBeLessThanOrEqual(note.sections[i - 1].endLine);
  });
});

test("one enormous line is split at spaces, and nothing is lost", () => {
  const raw = words(20_000);
  const note = check(raw);
  expect(note.sections.length).toBeGreaterThan(50);
  const seen = new Set(note.sections.flatMap((s) => s.text.trim().split(" ")));
  expect(seen.size).toBe(20_000);
  expect(note.sections.every((s) => s.startLine === 1 && s.endLine === 1 && s.tokens <= 520)).toBe(true);
  // a pasted image has no spaces either, and must not take forever
  const started = Date.now();
  expect(parseNote("a.md", "x".repeat(3_000_000)).sections.length).toBeGreaterThan(1000);
  expect(Date.now() - started).toBeLessThan(3000);
  // no spaces to split at, and characters made of two units must survive
  const emoji = parseNote("a.md", "🎉".repeat(5000)).sections;
  expect(emoji.length).toBeGreaterThan(1);
  expect(emoji.every((s) => /^(🎉)+$/u.test(s.text))).toBe(true);
});

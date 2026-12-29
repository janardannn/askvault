/** HTML that a model or a note mixes into Markdown. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { expect, test } from "vitest";
import { rehypeTags } from "@/app/components/chat/markdown-plugins";

const shown = (text: string) => renderToStaticMarkup(createElement(ReactMarkdown, { rehypePlugins: [() => rehypeTags()] }, text)).trim();
const words = (text: string) => shown(text).replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

test.each([
  ["Second <b>bold *and* more</b>", "<p>Second <b>bold <em>and</em> more</b></p>"],
  ["H<sub>2</sub>O and <u><i>both</i></u>", "<p>H<sub>2</sub>O and <u><i>both</i></u></p>"],
  ["One<br>Two<br/>Three", "<p>One<br/>Two<br/>Three</p>"],
  ["<b>one <i>two</b> three</i>", "<p><b>one two</b> three</p>"],
  ['A <span style="color:red">red</span> word', "<p>A red word</p>"],
])("formatting works and layout is left out: %s", (text, html) => expect(shown(text)).toBe(html));

test.each([
  "Use the <p> tag for a paragraph.",
  "Write <b> for bold and <i> for italics.",
  "Close it with </div> at the end.",
  "Put it between <b> and </b>.",
  "map<U>(f) gives a Set<S>, and Array<T> stays.",
  "- <b> makes text bold",
  "<p> is the tag for a paragraph.",
])("a tag that is only written about stays: %s", (text) => expect(words(text)).toBe(text.replace(/^- /, "")));

test("HTML that leaves out some ends, or whose end is still to come, shows no tags", () => {
  expect(words("<ul>\n<li>One\n<li>Two\n</ul>")).toBe("One\nTwo");
  expect(words('<div align="center">\n\nHello')).toBe("Hello");
  expect(words("<details>\n<summary>More</summary>\n\nInside\n\n</details>").replace(/\s+/g, " ")).toBe("More Inside");
  expect(words("<!-- a note --><style>p { color: red }</style>\n\nText")).toBe("Text");
});

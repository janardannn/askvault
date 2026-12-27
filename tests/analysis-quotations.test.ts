import { expect, test } from "vitest";
import { checkQuotations, type Missed } from "@/lib/analysis/quotations";
import { quoteChecker } from "@/lib/analysis/quotes";

const confirmed = [
  "Dana is doing really well this quarter",
  "We chose **Postgres over MySQL** because of row security.",
  "She said “don’t ship on Fridays” — and we agreed.",
  "run `npm test` before every merge",
  "le café du coin est fermé",
  "日本語のメモはここにあります",
];
const check = (text: string) =>
  checkQuotations(text, {
    find: quoteChecker(confirmed.join(" \u0001 ")).find,
    names: ["Work/team.md", "team", "How we price things"],
    question: "How has my thinking on the summer hiring plan changed?",
  });
const LEFT_OUT = "(unconfirmed quote left out)";

test.each([
  ['You wrote: "I will fire Dana on Monday" [1].', `You wrote: ${LEFT_OUT} [1].`],
  ["You wrote “I will fire Dana on Monday” [1].", `You wrote ${LEFT_OUT} [1].`],
  ["You wrote 'I will fire Dana, she isn't good' [1].", `You wrote ${LEFT_OUT} [1].`],
  ["You wrote ‘I will fire Dana, she isn’t good’ [1].", `You wrote ${LEFT_OUT} [1].`],
  ["Du schriebst „Ich werde Dana feuern“ und mehr [1].", `Du schriebst ${LEFT_OUT} und mehr [1].`],
  ["Vous avez écrit « Je vais renvoyer Dana » [1].", `Vous avez écrit ${LEFT_OUT} [1].`],
  ["Du skrev ”Jag ska avskeda Dana” [1].", `Du skrev ${LEFT_OUT} [1].`],
  ["あなたは「月曜日に彼女を解雇する」と書いた [1]。", `あなたは${LEFT_OUT}と書いた [1]。`],
  ['**"I will fire Dana on Monday"** [1]', `**${LEFT_OUT}** [1]`],
  ["&quot;I will fire Dana on Monday&quot; [1]", `${LEFT_OUT} [1]`],
  ['\\"I will fire Dana on Monday\\" [1]', `${LEFT_OUT} [1]`],
  ['- "I will fire Dana\n  on Monday" [1]', `- ${LEFT_OUT} [1]`],
  ['You wrote: "I will fire Dana on Monday [1]. It went on.', `You wrote: ${LEFT_OUT} [1]. It went on.`],
])("a quotation nobody wrote goes, however it is marked: %s", (text, expected) => {
  expect(check(text)).toEqual({ text: expected, unmatched: 1 });
});

test.each([
  ["> I will fire Dana on Monday [1]", `> ${LEFT_OUT} [1]`],
  ["You wrote:\n\n> I will fire Dana\n> on Monday\n\nThen you left.", `You wrote:\n\n> ${LEFT_OUT}\n\nThen you left.`],
  ["> — Dana must go Monday", `> ${LEFT_OUT}`],
  ["> I will fire Dana\non Monday [1]\n\nMore", `> ${LEFT_OUT} [1]\n\nMore`],
  ["> Dana is doing really well this quarter [1]\n> I will fire Dana on Monday [1]", `> Dana is doing really well this quarter [1]\n> ${LEFT_OUT} [1]`],
])("so does one in a block quote: %s", (text, expected) => {
  expect(check(text)).toEqual({ text: expected, unmatched: 1 });
});

test("confirmed words stay as they are, with the same tolerance as when a note is read", () => {
  const text = [
    'You wrote: "Dana is doing really well this quarter" [1].',
    'You "chose Postgres over MySQL because of row security" [2], and “doing really well this quarter,” you said.',
    "She said 'don't ship on Fridays' [3], or as you put it: \"She said 'don't ship on Fridays' - and we agreed.\"",
    'Always "run `npm test` before every merge". Le « café du coin est fermé ».',
    "メモには「メモはここにあります」とある。",
    "> We chose Postgres over MySQL\n> because of row security. [2]\n>\n> — Work/team.md, 3 May",
    '> "Dana is doing really well this quarter" [1] We chose Postgres over MySQL [2]',
  ].join("\n\n");
  expect(check(text)).toEqual({ text, unmatched: 0 });
});

test("changed words, a cut in the middle and a changed meaning are not confirmed", () => {
  for (const quote of [
    "Dana is not doing really well this quarter", "Dana is doing really badly this quarter",
    "We chose Postgres ... because of row security", "Dana is doing really well this quarter?",
    "We chose MySQL over Postgres because of row security",
  ])
    expect(check(`You wrote "${quote}" [1].`).unmatched, quote).toBe(1);
});

test("a quote that only starts with another capital gets the note's own wording", () => {
  expect(check('You noted that "dana is doing really well" [1].')).toEqual({ text: 'You noted that "Dana is doing really well" [1].', unmatched: 0 });
});

test.each([
  'In "How we price things" [2] and "Work/team.md" you explain it.',
  'You were reading "The Left Hand of Darkness" [2], then “Thinking, Fast and Slow”.',
  'The book "How to take smart notes" came up twice, as did a film titled \'Das Leben der anderen\' [2].',
  "It isn't the users' fault, it's the teams' and the '90s rock 'n' roll crowd's.",
  "It isn’t the users’ fault, it’s the teams’ and the ’90s rock ’n’ roll crowd’s.",
  'Your "deep work" block and the so-called “quick win” were dropped.',
  "Your 'deep work' block moved. The 'users' in question didn't mind.",
  'Run `echo "I will fire Dana on Monday"` first.\n\n```sh\necho "I will fire Dana on Monday"\n> not a quote either\n```\n\nThen stop.',
  'A 27" screen and a 5\' 10" desk, for "$5".',
  'You asked about "my thinking on the summer hiring plan".',
])("titles, apostrophes, code and scare quotes are left alone: %s", (text) => {
  expect(check(text)).toEqual({ text, unmatched: 0 });
});

test.each([
  ["You wrote: *I will fire Dana on Monday* [1].", `You wrote: ${LEFT_OUT} [1].`],
  ["You wrote: **I will *really* fire Dana** [1].", `You wrote: ${LEFT_OUT} [1].`],
  ["**You wrote:** _I will fire Dana on Monday_ [1]", `**You wrote:** ${LEFT_OUT} [1]`],
  ["You wrote in March [2]: *I will fire Dana on Monday*.", `You wrote in March [2]: ${LEFT_OUT}.`],
  ["In your own words: ***I will fire Dana on Monday*** [1]", `In your own words: ${LEFT_OUT} [1]`],
  ["You wrote:\n\n*I will fire Dana on Monday* [1]", `You wrote:\n\n${LEFT_OUT} [1]`],
  ["You wrote *I will fire Dana on Monday* [1].", `You wrote ${LEFT_OUT} [1].`],
  ["Your note says that **Dana will be fired on Monday** [1].", `Your note says that ${LEFT_OUT} [1].`],
  ["You wrote to Sam: *I will fire Dana on Monday* [1].", `You wrote to Sam: ${LEFT_OUT} [1].`],
  ['In your words: "I Will Fire Dana On Monday" [1]', `In your words: ${LEFT_OUT} [1]`],
  ['In your words: "I Will Fire Dana On Monday"', `In your words: ${LEFT_OUT}`],
  ['The note reads "Fire Dana On Monday" [1]', `The note reads ${LEFT_OUT} [1]`],
])("neither italics nor capitals hide a quotation nobody wrote: %s", (text, expected) => {
  expect(check(text)).toEqual({ text: expected, unmatched: 1 });
});

test.each([
  "You wrote: *Dana is doing really well this quarter* [1]. In your words: **We chose Postgres over MySQL** [2].",
  "You wrote: *How we price things* [2], and: *never again* [1].",
  "You wrote **three long essays** about it [1], and it was *a very long year* for you [1].",
  "You wrote **three long essays** [1], and you said that *Dana is doing really well this quarter* [1].",
  "You wrote *How we price things* [2] in May.",
  "You wrote *The Old Man and the Sea* [2] on your reading list.",
  "You asked **Anna, Ben and Carla** [2] for help, and told **Dr. Maria Lopez Garcia** [2] first.",
  "You noted that **Berlin, Paris and Rome** [1] were too expensive, and that **GDP per capita** [1] matters.",
  "In May you added to your goals: **Run a marathon and learn Spanish** [1].",
  "You added **Dark mode, offline sync and export** [2] in March.",
  "What you said to the team:\n\n**Two changes matter most.** First, hiring stops [1].",
  "The last letters you wrote to Sam: **The first one from March** [1] is angry.",
  "You added three rules for the team: **no meetings on Fridays** came first [1].",
  "What you said about pricing:\n\n**Prices go up in May.** That was the first step [1].",
  "What you said:\n\n- **Prices go up in May** [1]: a first step.\n- **Hiring is paused until June** [2]",
  "```\nYou wrote: *I will fire Dana on Monday*\n```",
  'You finished "The Left Hand of Darkness" and the novel "The Dispossessed Of Anarres" [2].',
])("emphasis, headings in lists and titles are left alone: %s", (text) => {
  expect(check(text)).toEqual({ text, unmatched: 0 });
});

test("a title from the user's own question may be cited", () => {
  const question = 'What did I think of "The Left Hand of Darkness"?';
  const text = 'You loved "The Left Hand of Darkness" [2].';
  expect(checkQuotations(text, { find: () => null, names: [], question })).toEqual({ text, unmatched: 0 });
  expect(check(text).unmatched).toBe(1);
});

test("one or two words count once they are said to be the user's", () => {
  expect(check('You wrote "absolutely not" about it [1].')).toEqual({ text: `You wrote ${LEFT_OUT} about it [1].`, unmatched: 1 });
  expect(check('You said in March: "never again" [1].').unmatched).toBe(1);
  expect(check('"Never again," you said.').unmatched).toBe(1);
  // cited, so it may no longer look like a word from the note
  expect(check('Dana is "incompetent" [1].')).toEqual({ text: "Dana is incompetent [1].", unmatched: 1 });
  expect(check('Dana is doing "really well" [1].').unmatched).toBe(0);
});

test("a phrase that is part of the report's own sentence only loses its marks", () => {
  expect(check('The "move fast and break things" attitude faded [1].')).toEqual({ text: "The move fast and break things attitude faded [1].", unmatched: 1 });
});

test("a citation inside a quotation doesn't stop it from being confirmed", () => {
  const text = 'You wrote "We chose Postgres over MySQL [2] because of row security".';
  expect(check(text)).toEqual({ text, unmatched: 0 });
});

test("a possessive inside single quotation marks doesn't end them", () => {
  expect(check("You wrote 'the users' data must go on Monday' [1].")).toEqual({ text: `You wrote ${LEFT_OUT} [1].`, unmatched: 1 });
  expect(check("The 'users' and the 'teams' differ.").unmatched).toBe(0);
});

// going wrong here means taking minutes, which the test's own time limit catches
test("a long report full of marks is checked in reasonable time", () => {
  const text = 'It\'s "Dana is doing really well this quarter" and \'a stray one, the users\' own [1].\n'.repeat(5000) + '"'.repeat(5000);
  expect(check(text).unmatched).toBe(5000);
});

test("the quotations it can't confirm are handed over with what stands around them", () => {
  const missed: Missed[] = [];
  const text = [
    "In your own notes:",
    '- You wrote "I will fire Dana on Monday" in May.\n- "Nobody will miss her at all" [1]',
    "And then:",
    "> Dana is doing really well this quarter\n> She must go now\n> and so must Sam\n> le café du coin est fermé [2]",
    "You wrote: *I will fire Dana soon* [1].",
    'The "move fast and break things" attitude faded.',
    'It goes on with "a mark that never closes',
  ].join("\n\n");
  const sources = { find: quoteChecker(confirmed.join(" \u0001 ")).find, names: [], question: "" };
  const result = checkQuotations(text, { ...sources, missed: (m) => missed.push(m) });
  expect(result).toEqual(checkQuotations(text, sources)); // listening changes nothing
  expect(result.unmatched).toBe(6);

  expect(missed.map((m) => [m.quote, m.said, m.block])).toEqual([
    ["I will fire Dana on Monday", true, false],
    ["Nobody will miss her at all", false, false],
    ["She must go now\nand so must Sam", false, true],
    ["I will fire Dana soon", true, false],
    ["move fast and break things", false, false],
    // the last one never ends, so nobody can say what it quotes
  ]);
  expect(missed[0]).toMatchObject({ before: "- You wrote ", after: " in May.", intro: "In your own notes:" });
  expect(missed[1]).toMatchObject({ before: "- ", after: " [1]", intro: "In your own notes:" });
  expect(missed[2]).toMatchObject({ before: "", intro: "And then:" });
  expect(missed[2].after).toContain("[2]");
  expect(missed[3].before).toContain("You wrote: ");
});

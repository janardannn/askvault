import { expect, test } from "vitest";
import { parseFindings } from "@/lib/analysis/findings";

const todo = { claim: "Email is open", quote: "- [ ] Email the landlord" };
const answer = (...list: object[]) => JSON.stringify({ findings: list });

test("a checkbox inside a broken or cut-off answer doesn't mean nothing was found", () => {
  const whole = answer(todo, { claim: "Rent", quote: "- [ ] Pay the rent" });
  for (let end = 1; end < whole.length - 1; end++) expect(parseFindings(whole.slice(0, end)), whole.slice(0, end)).toBeNull();
  expect(parseFindings(whole.slice(0, -1))).toHaveLength(2); // the list itself is complete
  // an unescaped quotation mark
  expect(parseFindings('{"findings": [{"claim": "Open", "quote": "- [ ] Email "the landlord""}]}')).toBeNull();
  expect(parseFindings('{"findings": [{"claim": "Empty", "quote": "tags: [] and "more""}]}')).toBeNull();
  expect(parseFindings('{"findings": [{"claim": "Code", "quote": "const x = {"findings": []}"}, {"claim": "cut')).toBeNull();
});

test("a checkbox beside or instead of an answer isn't an answer either", () => {
  expect(parseFindings("- [ ] Email the landlord")).toBeNull();
  expect(parseFindings("I found nothing [].")).toBeNull();
  expect(parseFindings(JSON.stringify(todo))).toBeNull();
});

test("an empty list counts when it is the answer", () => {
  for (const text of [
    '{"findings": []}', "[]", " [ ] ", "```json\n[]\n```", '```json\n{"findings": []}\n```',
    'Nothing here is relevant.\n\n{"findings": []}', 'I checked every task [ ] and [x] first. {"findings": []} Hope that helps',
    '{"result": {"findings": []}}', '<think>Maybe [1]?</think>{"findings": [],}',
  ])
    expect(parseFindings(text), text).toEqual([]);
});

test("an empty list doesn't hide findings that come after it, or an answer that was cut off", () => {
  expect(parseFindings(`The form is {"findings": []}. ${answer(todo)}`)).toEqual([todo]);
  expect(parseFindings(`The form is {"findings": []}. ${answer(todo).slice(0, -5)}`)).toBeNull();
  expect(parseFindings('<think>If nothing fits I answer {"findings": []}, but')).toBeNull();
});

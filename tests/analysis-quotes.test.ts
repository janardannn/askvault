import { expect, test } from "vitest";
import { verifyQuote } from "@/lib/analysis/quotes";

const note = [
  "# Pricing", // 1
  "", // 2
  "We chose **Postgres over MySQL** because of row security.", // 3
  "She said “don’t ship on Fridays” — and we agreed.", // 4
  "The rollout takes 10–12 weeks, start to finish.", // 5
  "", // 6
  "The heart is long and life is short, according to", // 7
  "the plaque by the door.", // 8
  "snake_case_names stay, and 2 * 3 apples is six.", // 9
  "日本語のメモはここにあります。来週までに決める。", // 10
  "ผู้ใช้ชอบราคาแบบรายเดือนมากกว่า", // 11
].join("\n");

const line = (quote: string, text = note) => verifyQuote(text, quote)?.line ?? null;

test("an exact quote is confirmed on its line, in the note's own words", () => {
  expect(verifyQuote(note, "because of row security")).toEqual({ line: 3, quote: "because of row security" });
});

test("emphasis, quote marks, dashes and spacing may differ", () => {
  expect(line("We chose Postgres over MySQL because")).toBe(3);
  expect(line('She said "don\'t ship on Fridays" - and we agreed.')).toBe(4);
  expect(line("takes 10-12 weeks")).toBe(5);
  expect(line("life is short,  according\nto the plaque")).toBe(7);
  expect(line("We *chose* __Postgres__ over MySQL")).toBe(3);
});

test("the saved quote is the note's wording, not the model's", () => {
  expect(verifyQuote(note, "chose Postgres over MySQL because")?.quote).toBe("chose Postgres over MySQL because");
  expect(verifyQuote(note, 'said "don\'t ship on Fridays"')?.quote).toBe("said “don’t ship on Fridays”");
  expect(verifyQuote(note, "is short, according to the plaque")?.quote).toBe("is short, according to the plaque");
});

test("anything else that differs is refused", () => {
  expect(line("We chose MySQL over Postgres")).toBeNull();
  expect(line("we chose Postgres over MySQL")).toBeNull(); // capital letter changed
  expect(line("because of the row security")).toBeNull(); // word added
  expect(line("ship on Fridays and we agreed")).toBeNull(); // words left out
  expect(line("takes 10-13 weeks, start")).toBeNull();
  expect(line("2 3 apples is six")).toBeNull(); // a sum isn't emphasis
  expect(line("snakecasenames stay, and")).toBeNull();
});

test("a quote has to start and end on whole words", () => {
  expect(line("art is long and life")).toBeNull();
  expect(line("heart is long and life")).toBe(7);
  expect(line("heart is long and li")).toBeNull();
});

test("languages written without spaces work", () => {
  expect(line("メモはここにあります")).toBe(10);
  expect(line("ชอบราคาแบบรายเดือน")).toBe(11);
  expect(line("メモはここにありません")).toBeNull();
});

test("accents match however they were typed", () => {
  expect(line("un café à Paris", "Rien.\nun cafe\u0301 a\u0300 Paris")).toBe(2);
});

test("trivially short quotes prove nothing", () => {
  for (const q of ["", "  ", "the", "is", "Postgres", "10", "**", "of row"]) expect(line(q)).toBeNull();
});

test("Windows line endings count once", () => {
  expect(line("the third line here", "one\r\ntwo\r\nthe third line here\r\n")).toBe(3);
});

test("a later match is found when an earlier one is part of a longer word", () => {
  expect(line("start one thing", "restart one thing\nstart one thing")).toBe(2);
});

// going wrong here means taking minutes, which the test's own time limit catches
test("a very long note is checked in reasonable time", () => {
  const long = "word **and** another — “thing”\n".repeat(60_000) + "The needle is right here.";
  expect(line("The needle is right here.", long)).toBe(60_001);
});

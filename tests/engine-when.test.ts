import { expect, test } from "vitest";
import { readWhen, settle } from "@/lib/engine/when";
const now = new Date(2026, 11, 28); // a Monday
const at = (q: string) => readWhen(q.toLowerCase(), now).spans.map((s) => `${s.from}..${s.to}`).join(" ");
test.each([
  ["from 1 March to 15 March 2025", "2025-03-01..2025-03-15"], ["between 1 March and 15 March 2025", "2025-03-01..2025-03-15"], ["from 1 to 15 March 2025", "2025-03-01..2025-03-15"],
  ["March 1-15, 2025", "2025-03-01..2025-03-15"], ["from 2026-03-01 to 2026-03-15", "2026-03-01..2026-03-15"], ["2024 to 2025", "2024-01-01..2025-12-31"], ["from March to June 2025", "2025-03-01..2025-06-31"],
  ["from November to February 2025", "2024-11-01..2025-02-31"], ["from 20 December 2025 to 5 January", "2025-12-20..2026-01-05"],
  ["from March 2025", "2025-03-01..2025-03-31"], ["in 2025", "2025-01-01..2025-12-31"], ["my 2025 journal", "2025-01-01..2025-12-31"], ["my plans for 2025", ""], ["2025 goals", ""], ["it cost 2000 euros", ""],
  ["entry from 15/03/2026", "2026-03-15..2026-03-15"], ["on 03/15/2026", "2026-03-15..2026-03-15"], ["15.3.2026", "2026-03-15..2026-03-15"], ["entry from 15 March", "-03-15..-03-15"], ["March 15th", "-03-15..-03-15"],
  ["in March", "-03-01..-03-31"], ["what may I have forgotten", ""], ["we march on", ""], ["in may", "-05-01..-05-31"], ["since 8 November", "-11-08..9999-12-31"], ["since 2024", "2024-01-01..9999-12-31"],
  ["before March 2025", "0000-01-01..2025-03-01"], ["last week", "2026-12-21..2026-12-27"], ["this month", "2026-12-01..2026-12-31"], ["last month", "2026-11-01..2026-11-30"], ["last year", "2025-01-01..2025-12-31"],
  ["the past week", "2026-12-21..2026-12-28"], ["last 3 months", "2026-09-28..2026-12-28"], ["yesterday's entry", "2026-12-27..2026-12-27"], ["last Friday", "2026-12-25..2026-12-25"],
  ["March 2025 and April 2025", "2025-03-01..2025-03-31 2025-04-01..2025-04-31"], ["in 2024 and in 2025", "2024-01-01..2024-12-31 2025-01-01..2025-12-31"], ["2025-03", "2025-03-01..2025-03-31"], ["version 1.2.2024 to 3", "2024-02-01..2024-02-01"], ["32/13/2025", ""],
  ["in the first week of March 2024", "2024-03-01..2024-03-07"], ["the last week of march", "-03-25..-03-31"], ["from the end of 2024", "2024-10-01..2024-12-31"], ["in early March 2025", "2025-03-01..2025-03-12"], ["mid-2025", "2025-04-01..2025-09-30"],
  ["since last month", "2026-11-01..9999-12-31"], ["until yesterday", "0000-01-01..2026-12-27"], ["before last week", "0000-01-01..2026-12-21"], ["since March until today", "2026-03-01..2026-12-28"], ["from March 2025 until now", "2025-03-01..2026-12-28"],
  ["between 2 and 4 March", "-03-02..-03-04"], ["the 2nd to the 4th of March", "-03-02..-03-04"], ["on 3, 4 and 5 May 2025", "2025-05-03..2025-05-03 2025-05-04..2025-05-04 2025-05-05..2025-05-05"],
  ["in Jan. and Feb. 2025", "2025-01-01..2025-01-31 2025-02-01..2025-02-31"], ["our 2024 and 2025 budgets", "2024-01-01..2024-12-31 2025-01-01..2025-12-31"], ["2025 compared to 2024", "2025-01-01..2025-12-31 2024-01-01..2024-12-31"],
  ["a few days ago", "2026-12-23..2026-12-26"], ["two weeks ago", "2026-12-11..2026-12-17"], ["a month ago", "2026-11-01..2026-11-30"], ["the day before yesterday", "2026-12-26..2026-12-26"], ["in the last ten days", "2026-12-18..2026-12-28"],
  ["last weekend", "2026-12-26..2026-12-27"], ["at the weekend", ""], ["what did I do Friday?", "2026-12-25..2026-12-25"], ["plans for Friday", ""], ["over the last year", "2025-12-28..2026-12-28"], ["the last two weeks of March", "-03-01..-03-31"],
  ["Q3 2025", "2025-07-01..2025-09-31"], ["in Q4", "-10-01..-12-31"], ["Q4 goals", ""], ["15/3/25", "2025-03-15..2025-03-15"], ["version 1.2.24", ""], ["3-4-2025", "2025-04-03..2025-04-03"], ["2025/03/04", "2025-03-04..2025-03-04"],
  ["why this may hurt", ""], ["this May", "-05-01..-05-31"], ["9/11", ""],
])("%s", (q, want) => expect(at(q)).toBe(want));
test("the year", () => {
  const s = (q: string, dates: string[]) => { const x = settle(readWhen(q, now).spans[0], dates, now); return `${x.from}..${x.to}`; };
  expect(s("in march", ["2024-03-02", "2025-07-01"])).toBe("2024-03-01..2024-03-31");
  expect(s("15 march", [])).toBe("2026-03-15..2026-03-15");
  expect(s("since 30 december", ["2026-12-20"])).toBe("2025-12-30..9999-12-31");
  expect(s("from december to february", ["2026-01-03"])).toBe("2025-12-01..2026-02-31");
  expect(s("before march", ["2020-01-01"])).toBe("0000-01-01..2026-03-01");
});
test("on a Saturday and a Sunday, the last weekend is the one before", () => {
  const weekend = (day: number, q: string) => readWhen(q, new Date(2026, 11, day)).spans.map((s) => `${s.from}..${s.to}`).join();
  expect([weekend(26, "last weekend"), weekend(27, "last weekend")]).toEqual(["2026-12-19..2026-12-20", "2026-12-19..2026-12-20"]);
  expect([weekend(26, "this weekend"), weekend(27, "this weekend")]).toEqual(["2026-12-26..2026-12-27", "2026-12-26..2026-12-27"]);
});

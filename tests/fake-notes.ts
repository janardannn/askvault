/** A made-up vault with a bit of everything: projects, a journal, recipes, reading, links and tags. */

export interface FakeNote {
  text: string;
  date: string;
}

const note = (date: string, tags: string[], body: string): FakeNote => ({
  date,
  text: `---\ndate: ${date}\ntags: [${tags.join(", ")}]\n---\n${body.trim()}\n`,
});

const HARBOUR = `
# Harbour app

A small app for booking boat berths. Two of us, evenings only.

## Goals

- Let a skipper book a berth in under a minute
- Work with a poor signal
- No accounts for one-off visitors

## Decisions

**2026-10-02** We picked SQLite on the device and sync later. A server first would have cost us the whole autumn.

**2026-10-19** Payments wait until spring. The harbour office is happy to take cash until then.

**2026-11-08** Dropped the live map. It drained the battery and nobody asked for it.

## Open questions

- [ ] Who answers the phone when a booking fails?
- [ ] Can we show depth without a paid chart licence?
- [x] Do we need push messages? No, text messages are enough.

## Links

See [[Harbour interviews]] and [[Offline sync]].
`;

const DOCKER = `
# Docker networking fix

Containers could reach the internet but not each other.

## What was wrong

The two services were on different bridge networks, so names didn't resolve.

## The fix

Put both on one named network and use the service name as the host:

\`\`\`yaml
services:
  api:
    networks: [backend]
  db:
    networks: [backend]
networks:
  backend: {}
\`\`\`

Then check with \`docker network inspect backend\`. If a name still doesn't resolve, restart the
daemon, because old rules can stay behind.

| Symptom | Cause |
|---|---|
| Name not found | Different networks |
| Connection refused | Service listens on localhost only |

Related: [[Offline sync]]
`;

const SLEEP = `
# What helps me sleep

Three weeks of notes, summed up.

> No screens after ten is the only rule that has worked every single time.

1. Lights down at nine
2. Coffee stops at noon
3. A cool room

==Late meals cost me about an hour.== See [[2026-12-01]] for the worst night.
`;

const NOTES: Record<string, FakeNote> = {
  "Projects/Harbour app/Harbour app.md": note("2026-11-08", ["harbour", "project"], HARBOUR),
  "Projects/Harbour app/Harbour interviews.md": note("2026-10-11", ["harbour", "research"], `
# Harbour interviews

## Marta, 38 ft ketch

"I ring ahead because the websites never load out there." She books the same three berths every summer.

## Jonas, day sailor

Wants to see depth first, price second. Doesn't care about photos.

## What I take from this

Speed on a weak signal matters more than any feature.`),
  "Projects/Harbour app/Offline sync.md": note("2026-10-20", ["harbour", "sqlite"], `
# Offline sync

Keep a queue of changes on the device and replay it when the signal is back.

## Conflicts

Last write wins for notes. Berth bookings must be confirmed by the harbour office instead.`),
  "Projects/Kitchen/Kitchen renovation.md": note("2026-12-14", ["home", "project"], `
# Kitchen renovation

## Budget

Total 8,400. Spent so far 3,150.

## Decisions

- Oak worktop, oiled, not lacquered
- Keep the window where it is
- Induction, because the gas line is old

## Open questions

- Who removes the old boiler?`),
  "Projects/Kitchen/Suppliers.md": note("2026-12-02", ["home"], "# Suppliers\n\nHallberg does worktops. Two weeks' notice.\n\nLindqvist does tiles, closed on Mondays."),
  "Reference/Docker/Docker networking fix.md": note("2026-09-17", ["docker", "reference"], DOCKER),
  "Reference/Docker/Image size.md": note("2026-08-03", ["docker", "reference"], "# Image size\n\nMulti-stage builds took the image from 1.2 GB to 140 MB."),
  "Reference/SQLite notes.md": note("2026-07-22", ["sqlite", "reference"], "# SQLite notes\n\n## Full text search\n\nFTS5 ranks with bm25. Lower is better.\n\n## Write-ahead log\n\nReaders don't block writers."),
  "Health/Sleep.md": note("2026-12-18", ["sleep", "health"], SLEEP),
  "Health/Running plan.md": note("2026-12-06", ["health"], "# Running plan\n\nThree easy runs a week. One long one on Sunday.\n\nKnee is fine under 12 km."),
  "Recipes/Rye bread.md": note("2026-11-29", ["recipe"], "# Rye bread\n\nStart the night before.\n\n1. 300 g rye, 300 g water, a spoon of starter\n2. Twelve hours covered\n3. Add 200 g wheat and 10 g salt\n4. Bake at 220 for 45 minutes"),
  "Recipes/Fish soup.md": note("2026-10-30", ["recipe"], "# Fish soup\n\nFennel, leek, saffron. Fish goes in last, five minutes, heat off."),
  "Reading/The Long Ships.md": note("2026-12-22", ["book"], "# The Long Ships\n\nFunny in a way I didn't expect. Orm is a coward about illness and brave about everything else.\n\nReminds me of [[Harbour interviews]]: people at sea talk plainly."),
  "Reading/Quiet systems.md": note("2026-09-05", ["book", "work"], "# Quiet systems\n\nThe argument: a good tool disappears. Compare with [[Meeting notes 2026-11-20]]."),
  "Work/Meetings/Meeting notes 2026-11-20.md": note("2026-11-20", ["work", "meeting"], "# Meeting notes\n\n## Decisions\n\nWe freeze the design on the first of December.\n\n## Actions\n\n- Ingrid writes the release note\n- I check the numbers for October"),
  "Work/Meetings/Meeting notes 2026-12-11.md": note("2026-12-11", ["work", "meeting"], "# Meeting notes\n\n## Decisions\n\nThe freeze moved to the eighth. Nobody was happy, but the tests weren't ready."),
  "Work/Onboarding.md": note("2026-06-15", ["work"], "# Onboarding\n\nDay one: laptop, badge, lunch. Day two: read the handbook and break something small."),
  "Ideas/log.md": note("2026-05-02", [], "# Log\n\nA running list of half ideas."),
  "Ideas/blog.md": note("2026-05-09", ["writing"], "# Blog\n\nWrite about why small tools last."),
  "Inbox.md": note("2026-12-26", [], "- Ring the harbour office\n- Order oil for the worktop\n- Return the library books"),
};

const DAYS = [
  "Slept badly, six hours at most. Coffee at four was a mistake.",
  "Long walk by the water. Thought about the berth booking flow and how to make it one screen.",
  "Good day at work. The numbers for October finally add up.",
  "Baked rye bread. Better crust than last time.",
  "Rang Marta about the app. She would pay for it if it worked without a signal.",
  "Slept eight hours. No screens after ten.",
  "Worktop arrived with a scratch. Hallberg will swap it.",
];
for (let day = 1; day <= 24; day++) {
  const date = `2026-12-${String(day).padStart(2, "0")}`;
  NOTES[`Journal/2026/${date}.md`] = note(date, day % 3 === 1 ? ["journal", "sleep"] : ["journal"], `# ${date}\n\n${DAYS[day % DAYS.length]}\n\n${DAYS[(day * 3 + 2) % DAYS.length]}`);
}

export const FAKE_NOTES = NOTES;

/** Made-up vaults of four people, a few hundred notes each: a parent, a consultant, a developer and a student. */
export type Files = Record<string, string>;
export function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ---- a parent: a journal with a template, the household, two kids
export function parent(): Files {
  const f: Files = {};
  const r = rng(5);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const plain = [
    "Long day at the office, home by seven.", "Took the kids to the park after school.", "Laundry, groceries, and a bit of reading.", "Rain all day. We built a fort in the living room.",
    "Early start, dropped the kids and went for a run.", "Quiet evening, watched an episode with Daniel.", "Worked from home, too many calls.", "Made pancakes for breakfast, everyone was happy.",
    "Tired today. Went to bed early.", "Coffee with a neighbour, talked about the street party.", "Cleaned the kitchen and fixed the drawer.", "Cycled to work for the first time in weeks.",
  ];
  const special: [string, number][] = [
    ["Leo had another asthma attack during the night and we used the blue inhaler.", 0.03], ["Ana had her swimming lesson and did a full length.", 0.06], ["Leo refused to go to school again.", 0.04],
    ["Argued with Daniel about money.", 0.04], ["Called Mum, she sounded tired.", 0.08], ["Mum's hip is getting worse.", 0.03], ["Migraine from noon onwards.", 0.05], ["Went to yoga with Priya.", 0.05],
    ["Thought about quitting my job again.", 0.03], ["The boiler made that noise again.", 0.02], ["Leo lost a tooth.", 0.01], ["Grateful for the garden.", 0.05], ["Ana's teacher, Mrs Okafor, called about the reading.", 0.02],
    ["Parents' evening at school.", 0.01], ["Meditated for ten minutes.", 0.07],
  ];
  for (let i = 0; i < 700; i++) {
    const d = new Date(2024, 0, 3 + Math.floor(i * 1.5));
    const day = iso(d);
    const bits = special.filter(([, p]) => r() < p).map(([t]) => t);
    f[`Journal/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${day}.md`] =
      `---\ndate: ${day}\ntags: [journal]\nmood: ${pick(["good", "ok", "low"])}\n---\n# ${day}\n\n## What happened\n${pick(plain)} ${bits.join(" ")}\n\n## Grateful for\n${pick(["sleep", "my family", "sunshine", "a good book", "coffee"])}\n\n## Tomorrow\n${pick(["Buy milk", "Call the plumber", "Pack lunches", "Pay the bill", "Nothing planned"])}\n`;
  }
  Object.assign(f, {
    "Kids/Leo/Asthma plan.md": "---\ntags: [health, leo]\n---\n# Asthma plan\n\nBrown inhaler morning and evening, blue one when needed. Dr Hughes reviews every six months.",
    "Kids/Leo/School report 2024.md": "# School report 2024\n\nLeo is strong in maths, needs support in writing.",
    "Kids/Leo/School report 2025.md": "# School report 2025\n\nLeo reads more fluently, still anxious before tests.",
    "Kids/Leo/Birthday ideas.md": "# Birthday ideas\n\nClimbing hall, or a treasure hunt in the woods. Dinosaur cake.",
    "Kids/Leo/Sizes.md": "# Sizes\n\nShoes 34, trousers 140.",
    "Kids/Ana/Swimming.md": "# Swimming\n\nLessons on Thursday at five. Badge 3 done.",
    "Kids/Ana/School report 2025.md": "# School report 2025\n\nAna is curious and kind, needs to practise reading aloud.",
    "Kids/Ana/Piano.md": "# Piano\n\nTeacher is Mr Lind. Practise 15 minutes a day.",
    "Kids/Ana/Birthday ideas.md": "# Birthday ideas\n\nArt studio party, or the zoo.",
    "Kids/Screen time rules.md": "# Screen time rules\n\nOne hour on school days, two at the weekend. No tablets at dinner.",
    "Kids/Allergies.md": "# Allergies\n\nAna: hazelnuts. Leo: cats and pollen.",
    "House/Boiler.md": "# Boiler\n\nServiced by Kovac Heating every October. Pressure should be 1.5 bar.",
    "House/Boiler replacement quotes.md": "# Boiler replacement quotes\n\nKovac 3,900. Thermix 4,400 with a heat pump option.",
    "House/Kitchen renovation.md": "# Kitchen renovation\n\nWe chose oak worktops because the stone was too cold. Budget 18,000. Builder: Marta Silva.",
    "House/Kitchen renovation - decisions.md": "# Kitchen renovation - decisions\n\nInduction hob, no island. Tiles from Lisbon.",
    "House/Paint colours.md": "# Paint colours\n\nHall: Skimming Stone. Leo's room: pale green.",
    "House/Garden plan.md": "# Garden plan\n\nRaised beds by the south wall. Tomatoes, beans, courgettes.",
    "House/Damp in the cellar.md": "# Damp in the cellar\n\nWater comes in after heavy rain. Two companies looked at it.",
    "House/Wifi and passwords.md": "# Wifi\n\nThe router is in the hall cupboard. Codes are in the safe.",
    "House/Mortgage.md": "---\ntags: [money, house]\n---\n# Mortgage\n\nFixed at 3.1% until June 2027.",
    "Money/Budget 2024.md": "---\ntags: [money]\n---\n# Budget 2024\n\nGroceries 900, childcare 1,200, savings 400.",
    "Money/Budget 2025.md": "---\ntags: [money]\n---\n# Budget 2025\n\nGroceries 980, childcare 700, savings 650.",
    "Money/Pension.md": "---\ntags: [money]\n---\n# Pension\n\nTwo old pots to combine. Ask the adviser.",
    "Money/Car insurance.md": "---\ntags: [money, car]\n---\n# Car insurance\n\nRenews on 4 May. Switched to Halden.",
    "Health/Migraines.md": "---\ntags: [health]\n---\n# Migraines\n\nTriggers: red wine, skipping lunch, bright screens. Tablets help if taken early.",
    "Health/Sleep.md": "---\ntags: [health]\n---\n# Sleep\n\nBetter without phone in the bedroom.",
    "Health/Doctor visits.md": "---\ntags: [health]\n---\n# Doctor visits\n\n2025-02-11: iron is low. 2025-08-03: blood pressure fine.",
    "Health/Running.md": "---\ntags: [health, sport]\n---\n# Running\n\n10k plan, three runs a week. Knee hurts downhill.",
    "Recipes/Lentil soup.md": "---\ntags: [recipe, vegetarian]\n---\n# Lentil soup\n\nRed lentils, cumin, lemon. 30 minutes.",
    "Recipes/Banana bread.md": "---\ntags: [recipe, baking]\n---\n# Banana bread\n\nThree bananas, 200 g flour, no hazelnuts because of Ana.",
    "Recipes/Chicken curry.md": "---\ntags: [recipe]\n---\n# Chicken curry\n\nCoconut milk, ginger, chicken thighs.",
    "Recipes/Sourdough.md": "---\ntags: [recipe, baking]\n---\n# Sourdough\n\nFeed the starter the evening before. 75% water.",
    "Recipes/Mum's apple cake.md": "---\ntags: [recipe, baking]\n---\n# Mum's apple cake\n\nSix apples, cinnamon, and patience.",
    "Travel/Portugal 2024/Itinerary.md": "# Itinerary\n\nLisbon three nights, then Lagos.",
    "Travel/Portugal 2024/Packing list.md": "# Packing list\n\nSun cream, inhaler, snorkels.",
    "Travel/Portugal 2024/What we loved.md": "# What we loved\n\nThe little beach, custard tarts, the slow train.",
    "Travel/Norway 2025/Itinerary.md": "# Itinerary\n\nBergen, the fjords by ferry, Oslo.",
    "Travel/Norway 2025/Costs.md": "# Costs\n\nFerry 220, huts 900, food far too much.",
    "Travel/Wish list.md": "# Wish list\n\nJapan in autumn, Slovenia, the Azores.",
    "People/Priya.md": "# Priya\n\nMet at yoga. Birthday 12 March. Vegetarian.",
    "People/Daniel.md": "# Daniel\n\nGift ideas: walking boots, a record.",
    "People/Mum.md": "# Mum\n\nHip operation planned for spring. Prefers calls in the morning.",
    "Work/Should I quit.md": "# Should I quit\n\nFor: energy, the kids. Against: the pension, the team.",
    "Work/Job applications.md": "# Job applications\n\nMuseum: rejected. Library: interview on the 9th.",
    "Books/Reading list.md": "# Reading list\n\nThe Overstory. Middlemarch. Gilead.",
    "Books/The Overstory.md": "# The Overstory\n\nTrees as characters. Slow start, wonderful end.",
    "Templates/Daily.md": "# {{date}}\n\n## What happened\n\n## Grateful for\n\n## Tomorrow\n",
  });
  return f;
}

// ---- a consultant: clients, meetings, projects, people
export const CLIENTS = ["Acme", "Nordbank", "Helio", "Bluefin", "Castor", "Verde Foods"];
export function consultant(): Files {
  const f: Files = {};
  const r = rng(17);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const people: Record<string, string[]> = { Acme: ["Sarah Lind", "Tom Becker"], Nordbank: ["Ingrid Moe", "Sarah Holt"], Helio: ["Raj Patel"], Bluefin: ["Chen Wei"], Castor: ["Anna Novak", "Tom Reilly"], "Verde Foods": ["Lucia Marin"] };
  const points = [
    "Agreed to send the timeline by Friday.", "The budget is tight and they asked for a discount.", "Scope: they want reporting added in phase two.", "Risk: the data migration depends on their IT team.", "They liked the prototype.", "Procurement needs three quotes.",
    "Next step is a workshop with the sales team.", "Discussed pricing and the retainer.", "The deadline moved by two weeks.", "They are unhappy with the response times.", "Decided to postpone the launch.", "Security review is still open.",
  ];
  for (let i = 0; i < 420; i++) {
    const c = CLIENTS[i % CLIENTS.length];
    const d = new Date(2024, 0, 8 + Math.floor(i * 2.4));
    const kind = pick(["weekly", "steering", "workshop", "call", "kickoff"]);
    f[`Clients/${c}/Meetings/${iso(d)} ${c} ${kind}.md`] = `---\ndate: ${iso(d)}\ntype: meeting\ntags: [meeting, client/${c.toLowerCase().replace(" ", "-")}]\nattendees: [${pick(people[c])}, me]\n---\n# ${iso(d)} ${c} ${kind}\n\n## Attendees\n- ${pick(people[c])}\n\n## Notes\n- ${pick(points)}\n- ${pick(points)}\n\n## Action items\n- [ ] ${pick(["Send the slides", "Update the plan", "Call back", "Draft the proposal", "Check the invoice"])}\n`;
  }
  for (const c of CLIENTS) {
    f[`Clients/${c}/${c}.md`] = `---\ntags: [client]\n---\n# ${c}\n\nContacts: ${people[c].join(", ")}. Industry and history below.`;
    f[`Clients/${c}/Proposal ${c} 2024.md`] = `# Proposal ${c} 2024\n\nPhase one 40,000. Phase two to be agreed.`;
    f[`Clients/${c}/Lessons learned.md`] = `# Lessons learned\n\nStart with the data. Ask who decides.`;
    f[`Clients/${c}/Contract.md`] = `# Contract\n\nNotice period of 30 days. Rate 1,100 a day.`;
    for (const p of people[c]) f[`People/${p}.md`] = `---\ntags: [person]\n---\n# ${p}\n\nWorks at ${c}. ${pick(["Direct, prefers short emails.", "Likes detail.", "Always late, very kind."])}`;
  }
  for (let i = 0; i < 260; i++) {
    const d = new Date(2024, 0, 8 + i * 4);
    f[`Daily Notes/${iso(d)}.md`] = `# ${iso(d)}\n\n- [ ] ${pick(["Expenses", "Prepare slides", "Email the accountant", "Review the draft", "Book a train"])}\n- ${pick(["Good focus in the morning.", "Too many calls.", "Felt stressed about the deadline.", "Lunch with a former colleague.", "Read about pricing models."])}\n- ${pick(CLIENTS)}: ${pick(["sent the update", "waiting for an answer", "invoice paid"])}\n`;
  }
  Object.assign(f, {
    "Projects/Website relaunch.md": "# Website relaunch\n\nNew positioning: fewer services. Launch in June.",
    "Projects/Newsletter.md": "# Newsletter\n\nMonthly, 600 readers. Best issue was about saying no.",
    "Projects/Hiring an assistant.md": "# Hiring an assistant\n\nTen hours a week, bookkeeping and travel.",
    "Projects/Pricing change/Why value-based pricing.md": "# Why value-based pricing\n\nDay rates punish speed. Moving to fixed fees.",
    "Projects/Pricing change/New price list.md": "# New price list\n\nDiagnostic 6,000. Roadmap 14,000.",
    "Business/Taxes 2024.md": "# Taxes 2024\n\nVAT quarterly. Home office counts.",
    "Business/Taxes 2025.md": "# Taxes 2025\n\nAccountant: Petra Vogel. Deadline 31 July.",
    "Business/Insurance.md": "# Insurance\n\nLiability cover with Halden, 1 million.",
    "Business/Strategy 2025.md": "# Strategy 2025\n\nTwo big clients at most. More writing.",
    "Business/Goals 2026.md": "# Goals 2026\n\nFour-day week, one course.",
    "Ideas/Course on facilitation.md": "# Course on facilitation\n\nSix sessions, small groups.",
    "Ideas/Book.md": "# Book\n\nA short book on difficult meetings.",
    "Methods/Stakeholder mapping.md": "---\ntags: [method]\n---\n# Stakeholder mapping\n\nPower and interest grid. Do it in the first week.",
    "Methods/Retrospectives.md": "---\ntags: [method]\n---\n# Retrospectives\n\nStart, stop, continue. Keep to one hour.",
    "Methods/Interview guide.md": "---\ntags: [method]\n---\n# Interview guide\n\nOpen questions, then examples.",
    "Methods/Design sprint.md": "---\ntags: [method]\n---\n# Design sprint\n\nFive days. Test on day five.",
    "Templates/Meeting.md": "---\ntags: [meeting]\n---\n# {{title}}\n\n## Attendees\n\n## Notes\n\n## Action items\n",
    "Books/Never Split the Difference.md": "# Never Split the Difference\n\nMirroring, labels, calibrated questions.",
    "Books/The Coaching Habit.md": "# The Coaching Habit\n\nAsk: and what else?",
    "Inbox/Burnout.md": "# Burnout\n\nSigns: no joy on Mondays, short temper. Took a week off in May.",
    "Inbox/Train tickets.md": "# Train tickets\n\nBook 60 days ahead.",
  });
  return f;
}

// ---- a student who also writes a thesis
export function student(): Files {
  const f: Files = {};
  const r = rng(29);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const courses: Record<string, string[]> = {
    "Cell Biology": ["Membranes", "Mitochondria", "The cell cycle", "Apoptosis", "Protein folding", "Signalling pathways", "The cytoskeleton", "Meiosis", "Mitosis", "Stem cells"],
    "Organic Chemistry": ["Alkanes", "Chirality", "SN1 and SN2 reactions", "Aromaticity", "Carbonyls", "Acids and bases", "Spectroscopy", "Polymers", "Radicals", "Amines"],
    "Statistics": ["Probability", "Distributions", "Hypothesis testing", "Regression", "Bayes theorem", "ANOVA", "Sampling", "Confidence intervals", "Power analysis", "Nonparametric tests"],
    "History of Science": ["Copernicus", "Newton and gravity", "Darwin and evolution", "The germ theory", "Curie and radioactivity", "Lavoisier", "Mendel", "The Royal Society", "Rosalind Franklin", "The Manhattan Project"],
  };
  const fill = ["Exam hint: likely question.", "See the textbook, chapter 4.", "I didn't get this part.", "The professor went too fast.", "Good diagram on slide 12.", "Compare with last week."];
  const day0 = new Date(2025, 8, 1);
  let n = 0;
  for (const [course, topics] of Object.entries(courses)) {
    topics.forEach((t, i) => {
      const d = new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() + i * 7 + (n % 4));
      f[`University/${course}/Lectures/Lecture ${String(i + 1).padStart(2, "0")} - ${t}.md`] = `---\ncourse: ${course}\ndate: ${iso(d)}\ntags: [lecture, ${course.toLowerCase().replace(/ /g, "-")}]\n---\n# Lecture ${i + 1} - ${t}\n\n## Summary\n\n${t} is the subject of today. ${pick(fill)}\n\n## Details\n\n${t}: definition, examples and exceptions. ${pick(fill)}\n\n## Questions\n\n- ${pick(fill)}\n`;
      f[`University/${course}/Exercises/Sheet ${String(i + 1).padStart(2, "0")}.md`] = `---\ntags: [exercise]\n---\n# Sheet ${i + 1}\n\nProblems on ${t.toLowerCase()}. ${pick(fill)}\n`;
    });
    f[`University/${course}/Exam prep.md`] = `# Exam prep\n\nPast papers from 2022 to 2024. Focus on ${topics[1].toLowerCase()} and ${topics[4].toLowerCase()}.`;
    f[`University/${course}/Overview.md`] = `# ${course}\n\nProfessor ${pick(["Hale", "Okoro", "Weiss", "Tanaka"])}. ${topics.length} lectures.`;
    n++;
  }
  const authors = ["Smith", "Garcia", "Chen", "Müller", "Okafor", "Rossi", "Kim", "Novak", "Silva", "Brown"];
  const subj = ["sleep and memory consolidation", "gut microbiome and mood", "caffeine and attention", "exercise and hippocampal volume", "screen light and melatonin", "napping in adolescents", "stress and cortisol", "REM sleep and emotion", "circadian rhythm in shift workers", "memory in older adults"];
  for (let i = 0; i < 160; i++) {
    const a = authors[(i * 7) % 10], y = 2005 + (i % 20), s = subj[i % 10];
    f[`Papers/${a} ${y} - ${s[0].toUpperCase() + s.slice(1)} ${i}.md`] = `---\nauthors: [${a}]\nyear: ${y}\ntags: [paper, ${pick(["to-read", "read", "cited"])}]\n---\n# ${a} ${y} - ${s} ${i}\n\n## Question\n\nDoes ${s} matter?\n\n## Method\n\n${pick(["Randomised trial with 40 people.", "Cohort of 2,000 adults.", "Meta-analysis of 31 studies.", "fMRI, n = 18.", "Mouse model."])}\n\n## Findings\n\n${pick(["Small effect.", "Large effect, but noisy.", "No effect.", "Effect only in women."])}\n\n## My thoughts\n\n${pick(["Weak statistics.", "Useful for chapter 2.", "Cite in the introduction.", "Interesting design."])}\n`;
  }
  for (let i = 0; i < 120; i++) {
    const d = new Date(2025, 8, 1 + i);
    f[`Diary/${iso(d)}.md`] = `# ${iso(d)}\n\n${pick(["Library until nine.", "Overslept and missed the lecture.", "Gym, then studied chemistry with Noor.", "Called home.", "Coffee with Noor.", "Worked at the bakery.", "Panicked about the exam.", "Nice walk by the canal."])} ${pick(["Felt lonely.", "Felt good.", "Slept badly.", "Too much coffee.", "Proud of myself.", ""])}\n`;
  }
  Object.assign(f, {
    "Thesis/Outline.md": "# Outline\n\n1 Introduction, 2 Background, 3 Method, 4 Results.", "Thesis/Chapter 1 - Introduction.md": "# Chapter 1 - Introduction\n\nWhy naps matter for students.", "Thesis/Chapter 2 - Background.md": "# Chapter 2 - Background\n\nMemory consolidation and slow wave sleep.", "Thesis/Chapter 3 - Method.md": "# Chapter 3 - Method\n\nForty students, two weeks, sleep diaries.",
    "Thesis/Feedback from supervisor.md": "# Feedback from supervisor\n\nProfessor Hale: narrow the question, fewer variables.", "Thesis/Meeting 2025-10-14.md": "# Meeting 2025-10-14\n\nHale wants a pilot before Christmas.", "Thesis/Meeting 2025-11-18.md": "# Meeting 2025-11-18\n\nPilot approved. Ethics form is missing.",
    "Ideas/Side project app.md": "# Side project app\n\nFlashcards from lecture notes.", "Ideas/Startup.md": "# Startup\n\nMeal boxes for students.",
    "Life/Rent and bills.md": "# Rent and bills\n\nRent 540, internet 25, phone 12.", "Life/Internship applications.md": "# Internship applications\n\nBiogen: applied. Roche: interview in January. Max Planck: rejected.", "Life/Visa.md": "# Visa\n\nExtension needed before March 2026. Bring the bank statement.", "Life/Flat rules.md": "# Flat rules\n\nCleaning rota, quiet after eleven.",
    "Life/Recipes/Dal.md": "# Dal\n\nOnions, lentils, turmeric.", "Life/Recipes/Shakshuka.md": "# Shakshuka\n\nEggs, tomatoes, peppers.",
    "Languages/German/Der die das.md": "# Der die das\n\nEndings that give away the gender.", "Languages/German/Cases.md": "# Cases\n\nNominative, accusative, dative, genitive.", "Languages/German/Vocabulary week 1.md": "# Vocabulary week 1\n\nBrot, Milch, Strasse.", "Languages/German/Vocabulary week 2.md": "# Vocabulary week 2\n\nBahnhof, Fahrkarte.",
    "Clubs/Debating.md": "# Debating\n\nTuesday evenings. Motion on nuclear power.", "Clubs/Chess.md": "# Chess\n\nSicilian defence, openings to learn.",
  });
  return f;
}

// ---- a developer
export function developer(): Files {
  const f: Files = {};
  const r = rng(43);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const tech = ["Kubernetes", "Postgres", "React", "Redis", "Terraform", "Go", "TypeScript", "Kafka", "Nginx", "Docker"];
  const things = ["timeouts", "indexes", "memory leaks", "caching", "permissions", "logging", "migrations", "retries", "testing", "deployment"];
  for (let i = 0; i < 200; i++) {
    const t = tech[i % 10], th = things[Math.floor(i / 10) % 10];
    f[`TIL/${t}/${t} ${th}${i >= 100 ? " part 2" : ""}.md`] = `---\ntags: [til, ${t.toLowerCase()}]\n---\n# ${t} ${th}${i >= 100 ? " part 2" : ""}\n\n${pick(["Set the read option before the open call.", "The default is wrong for us.", "Works well with a small pool.", "Watch the logs while it runs."])}\n\n\`\`\`\n${t.toLowerCase()} --${th.replace(" ", "-")} on\n\`\`\`\n\n## Notes\n\n${pick(tech)} does this differently.\n`;
  }
  const services = ["billing", "search", "checkout", "notifications", "auth"];
  for (let i = 0; i < 60; i++) {
    const d = new Date(2024, 1, 3 + i * 14), s = services[i % 5];
    f[`Work/Incidents/${iso(d)} ${s} outage.md`] = `---\ntags: [incident]\nseverity: ${1 + (i % 3)}\n---\n# ${iso(d)} ${s} outage\n\n## Timeline\n\nAlert at 03:${10 + (i % 40)}. ${pick(["Priya", "Marek", "Jonas"])} was on call.\n\n## Cause\n\n${pick(["Connection pool exhausted.", "Bad deploy.", "Expired certificate.", "Disk full.", "Slow query after the migration."])}\n\n## Follow up\n\n${pick(["Add an alert.", "Write a runbook.", "Raise the limit."])}\n`;
  }
  const adr = ["Use Postgres instead of MongoDB", "Move billing to its own service", "Adopt feature flags", "Switch from REST to gRPC", "Keep the monolith for checkout", "Use Kafka for events", "Drop Internet Explorer", "Write new services in Go", "Hosted search with Algolia", "Store sessions in Redis"];
  adr.forEach((t, i) => (f[`Work/Decisions/ADR-${String(i + 1).padStart(3, "0")} ${t}.md`] = `---\nstatus: ${pick(["accepted", "superseded"])}\ntags: [adr]\n---\n# ADR-${String(i + 1).padStart(3, "0")} ${t}\n\n## Context\n\nWe needed to decide.\n\n## Decision\n\n${t}, because the team knows it.\n\n## Consequences\n\nMore work at first.\n`));
  for (let i = 0; i < 50; i++) {
    const d = new Date(2025, 0, 6 + i * 7);
    const w = pick(["Marek", "Priya", "Jonas"]);
    f[`Work/1-1s/${iso(d)} 1-1 with ${w}.md`] = `# ${iso(d)} 1-1 with ${w}\n\n- ${pick(["Wants to lead a project.", "Worried about the on call load.", "Promotion case needs examples.", "Holiday in August."])}\n`;
  }
  for (let i = 0; i < 90; i++) {
    const d = new Date(2025, 9, 1 + i);
    f[`Log/${iso(d)}.md`] = `# ${iso(d)}\n\n- ${pick(["Reviewed two pull requests", "Fixed the flaky test", "Paired with Marek on search", "Upgraded Node", "Wrote the runbook for billing"])}\n- ${pick(["Lunch run", "Back pain again", "Read about Rust", "Standing desk arrived"])}\n`;
  }
  Object.assign(f, {
    "Projects/askbot/Architecture.md": "# Architecture\n\nA worker, a queue and a small web page.", "Projects/askbot/Roadmap.md": "# Roadmap\n\nVoice input, then sharing.", "Projects/askbot/User feedback.md": "# User feedback\n\nToo slow on phones. People love the quotes.", "Projects/Homelab/Setup.md": "# Setup\n\nThree mini PCs, Proxmox.", "Projects/Homelab/Backup strategy.md": "# Backup strategy\n\nNightly to the NAS, weekly offsite.", "Projects/Home automation.md": "# Home automation\n\nLights, blinds, thermostat over Zigbee.",
    "Work/Performance review 2024.md": "# Performance review 2024\n\nStrong on delivery, delegate more.", "Work/Performance review 2025.md": "# Performance review 2025\n\nPromoted to staff. Mentor two people.", "Work/Salary negotiation.md": "# Salary negotiation\n\nAsked for 12%, got 8% and shares.", "Work/On call runbook.md": "# On call runbook\n\nCheck the dashboard, then the logs. Call the lead for severity 1.",
    "Talks/Why we left microservices.md": "# Why we left microservices\n\nConference talk in Berlin, 30 minutes.", "Talks/Testing without fear.md": "# Testing without fear\n\nMeetup talk. Small steps.", "Interview prep/System design.md": "# System design\n\nStart with the load, then the data.", "Interview prep/Behavioural questions.md": "# Behavioural questions\n\nTell a story in four parts.",
    "Reading/Designing Data-Intensive Applications.md": "# Designing Data-Intensive Applications\n\nReplication, partitioning, consensus.", "Reading/The Pragmatic Programmer.md": "# The Pragmatic Programmer\n\nTracer bullets, orthogonality.", "Snippets/git undo.md": "# git undo\n\ngit reset --soft HEAD~1", "Snippets/git bisect.md": "# git bisect\n\nFind the commit that broke it.", "Snippets/ffmpeg gif.md": "# ffmpeg gif\n\nffmpeg -i in.mov out.gif", "Languages/C++ templates.md": "# C++ templates\n\nErrors from hell.", "Languages/C# async.md": "# C# async\n\nConfigureAwait everywhere.", "Languages/Rust ownership.md": "# Rust ownership\n\nBorrow, move, copy.",
  });
  return f;
}

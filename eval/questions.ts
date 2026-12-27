/** Questions with the note or notes that answer them. Written before any tuning. */

import type { Filters } from "../lib/engine/protocol";

export type Kind = "exact words" | "reworded" | "only its name" | "dates" | "links" | "no answer";

export interface Question {
  kind: Kind;
  ask: string;
  /** Any of these is a right answer. Empty means the vault doesn't say. */
  right: string[];
  /** Filters the assistant would set for a question about a period, folder or tag. */
  filters?: Filters;
  /** The note a question about links starts from. */
  from?: string;
}

const q = (kind: Kind, ask: string, right: string[], extra: Partial<Question> = {}): Question => ({ kind, ask, right, ...extra });

export const questions: Question[] = [
  q("exact words", "Why did we pick Mollie over Stripe?", ["Work/Harbor/Harbor decisions.md"]),
  q("exact words", "docker fix networking", ["Work/Docker networking.md"]),
  q("exact words", "What does boiler code 0.7 mean?", ["Home/Boiler.md"]),
  q("exact words", "How much salt goes in the sourdough bread?", ["Recipes/Sourdough bread.md"]),
  q("exact words", "When is Jonne's birthday and what gift ideas do I have?", ["People/Jonne.md"]),
  q("exact words", "How do I roll back a release?", ["Work/How we deploy.md"]),
  q("exact words", "Notes about the ferry board game", ["Ideas/Ferry crossing board game.md"]),
  q("exact words", "What did I pay for the oak planks for the bookcase?", ["Home/Bookcase project.md"]),
  q("exact words", "What did I think of The Overstory?", ["Reading/The Overstory.md"]),
  q("exact words", "Which exercises did the physiotherapist give me for my shoulder?", ["Health/Physio exercises.md"]),
  q("exact words", "How do I find slow queries in SQL?", ["Work/SQL recipes.md"]),
  q("exact words", "Is C++ mentioned anywhere?", ["Inbox.md"]),

  q("reworded", "Trouble with insomnia", ["Journal/2024-01-21.md", "Health/Sleep log.md"]),
  q("reworded", "Did I get a promotion or a raise?", ["Work/Meetings/2024-06-17 Pay review.md"]),
  q("reworded", "Which applicant should be rejected?", ["Work/Interview notes Bastian.md"]),
  q("reworded", "Saving for a mortgage deposit", ["Money/House fund.md"]),
  q("reworded", "Seasonal depression and what helps against it", ["Journal/2024-11-23.md"]),
  q("reworded", "Which plumber handles emergencies?", ["Home/Who to call.md", "Home/Boiler.md"]),
  q("reworded", "Snowy sci-fi story about friendship", ["Reading/The Left Hand of Darkness.md"]),
  q("reworded", "Unsure if we should relocate to the countryside", ["Journal/2024-07-07.md"]),
  q("reworded", "Lending equipment between people who live nearby", ["Ideas/Neighbourhood tool library.md"]),
  q("reworded", "Vegan-friendly fast supper", ["Recipes/Weeknight peanut noodles.md"]),
  q("reworded", "Father recovering in hospital", ["Journal/2024-03-27.md", "Journal/2024-03-03.md"]),

  // these notes never say what they are about: only the file's name does, in other words than the question
  q("only its name", "How do I change the battery of the fire detector?", ["Home/Smoke alarm.md"]),
  q("only its name", "Which vehicle policy did we pick?", ["Money/Car insurance.md"]),
  q("only its name", "Where are the tent and the sleeping bags?", ["Travel/Camping gear.md"]),
  q("only its name", "Which pills help against my pollen allergy?", ["Health/Hay fever.md"]),
  q("only its name", "What is the combination for my bike chain?", ["Home/Bicycle lock.md"]),
  q("only its name", "What computer am I getting from my employer?", ["Work/New laptop.md"]),

  q("dates", "What did I write in the first week of March 2024?", ["Journal/2024-03-03.md"], { filters: { after: "2024-03-01", before: "2024-03-07" } }),
  q("dates", "What happened in May 2024 with the payments?", ["Work/Harbor/Incident 2024-05-19.md"], { filters: { after: "2024-05-01", before: "2024-05-31" } }),
  q("dates", "Which trips did I make in 2023?", ["Travel/Norway by train 2023.md", "Travel/Weekend in Ghent.md"], { filters: { after: "2023-01-01", before: "2023-12-31" } }),
  q("dates", "Journal entries from the end of 2024 looking back", ["Journal/2024-12-29.md"], { filters: { folder: "Journal", after: "2024-12-01", before: "2024-12-31" } }),
  q("dates", "Meetings in March 2024 about the pilot", ["Work/Meetings/2024-03-11 Harbor weekly.md", "Work/Meetings/2024-03-18 One on one with Mirela.md"], { filters: { folder: "Work/Meetings", after: "2024-03-01", before: "2024-03-31" } }),
  q("dates", "Which interviews did I do in September 2024?", ["Work/Interview notes Aylin.md", "Work/Interview notes Bastian.md"], { filters: { after: "2024-09-01", before: "2024-09-30" } }),

  q("links", "Which notes point to the page about offline ticket checks?", ["Work/Harbor/Harbor overview.md", "Work/Meetings/2024-02-12 Harbor weekly.md"], { from: "Work/Harbor/Offline ticket checks.md" }),
  q("links", "Where do I refer to Grandma's soup recipe?", ["Recipes/Dinner for six.md"], { from: "Recipes/Grandma's lentil soup.md" }),
  q("links", "Who has my copy of The Left Hand of Darkness, according to the notes that link to it?", ["People/Okan.md"], { from: "Reading/The Left Hand of Darkness.md" }),
  q("links", "Which essay builds on Four Thousand Weeks?", ["Ideas/Essay on enough.md"], { from: "Reading/Four Thousand Weeks.md" }),
  q("links", "What does the Lisbon note refer to?", ["Travel/Packing list.md"], { from: "Travel/Lisbon 2024.md" }),

  q("no answer", "What is the wifi password at my parents' house?", []),
  q("no answer", "Notes on kubernetes autoscaling", []),
  q("no answer", "Which vaccinations do I need for Vietnam?", []),
  q("no answer", "Chess openings", []),
  q("no answer", "zirconium", []),
  q("no answer", "Cryptocurrency", []),
];

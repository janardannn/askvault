/** A made-up vault for the quality test. Nobody in it is real. */

const notes: Record<string, string> = {
  // ---- work -------------------------------------------------------------------
  "Work/Harbor/Harbor overview.md": `---
tags: [work, harbor]
created: 2024-01-08
---
# Harbor overview
Harbor is the booking system we are building for small ferry companies. Owner: Mirela. Design: Tobias. I run the backend with Okan.

## Goals
- A passenger can buy a ticket in under a minute.
- The crew can check tickets without a signal.
- Replace the spreadsheet the Nordvik office still uses.

## Links
See [[Harbor decisions]], [[Offline ticket checks]] and [[Harbor launch checklist]].
`,
  "Work/Harbor/Harbor decisions.md": `---
tags: [work, harbor, decisions]
created: 2024-01-15
---
# Harbor decisions
A running list. Newest at the bottom.

## Payment provider
We picked Mollie over Stripe because two of the three ferry companies already have an account and the fees for iDEAL are lower. Stripe had the nicer documentation. Revisit if we ever sell outside the EU.

## Database
PostgreSQL on a single machine, nightly dumps to object storage. Okan argued for DynamoDB. We decided against it: nobody on the team has run it, and our busiest hour is about 400 bookings.

## Seat maps
Postponed. None of the pilot companies assign seats, so we would be building it for a customer we don't have.

## Languages
Launch in Dutch, English and German. Frisian was requested by Terschelling and goes on the wish list.

## Refunds
Automatic until two hours before departure, by hand after that. Mirela wanted everything by hand at first, but the support numbers from the pilot changed her mind.
`,
  "Work/Harbor/Offline ticket checks.md": `---
tags: [work, harbor]
created: 2024-02-02
---
# Offline ticket checks
The scanners lose signal ten minutes out of port. Tickets carry a signed code, so a scanner can verify them on its own and upload the scans later.

## Open problems
- Two scanners can accept the same ticket while both are offline. We accept that risk and flag it when they sync.
- Clocks on the old handhelds drift by up to four minutes.

## Tried and dropped
Peer-to-peer over Bluetooth between scanners. Pairing failed about one time in five on the rusty deck of the Zeehond.
`,
  "Work/Harbor/Harbor launch checklist.md": `---
tags: [work, harbor]
created: 2024-04-22
---
# Harbor launch checklist
- [x] Load test at three times the summer peak
- [x] Status page
- [ ] Print quick reference cards for the crew
- [ ] Translate the refund emails
- [ ] Rehearse the rollback with Okan

Go-live is planned for 14 May 2024, a Tuesday, because Mondays have the most freight.
`,
  "Work/Harbor/Incident 2024-05-19.md": `---
tags: [work, harbor, incident]
date: 2024-05-19
---
# Checkout down for 47 minutes
## What happened
At 10:12 every payment started failing. The certificate for the payment callback had expired overnight. Renewal was automated, but the job ran under Tobias's old account, which was closed in April.

## Fix
Renewed by hand at 10:59. Moved the job to a service account and added an alert two weeks before any certificate runs out.

## Lessons
Nobody noticed for eleven minutes, because we only watched the website and not completed bookings.
`,
  "Work/Meetings/2024-02-12 Harbor weekly.md": `# Harbor weekly
Present: Mirela, Tobias, Okan, me

- Pilot with Rederij Doeksen moved to March.
- Tobias showed the new departure board. Everyone liked the big clock.
- Okan worries about the scanners. See [[Offline ticket checks]].
- Action: I write down why we chose Mollie.
`,
  "Work/Meetings/2024-03-11 Harbor weekly.md": `# Harbor weekly
Present: Mirela, Okan, me. Tobias was ill.

- First pilot sailing went well: 212 passengers, 3 paper tickets.
- Crew want larger buttons, they wear gloves.
- Mirela asked for a daily revenue email. Small, I'll do it.
- We drop the loyalty points idea.
`,
  "Work/Meetings/2024-03-18 One on one with Mirela.md": `# One on one with Mirela
- She is happy with the pilot and wants me to delegate more to Okan.
- I said I miss writing code. We agreed on two mornings a week without calls.
- Pay review comes in June. She hinted at senior level.
- I should prepare examples of where I led and didn't only build.
`,
  "Work/Meetings/2024-06-17 Pay review.md": `# Pay review
Got the senior title and 6 percent. I had hoped for 8. Mirela explained the band and showed me the numbers, which I appreciated. Next review in twelve months.

What she praised: calm during the [[Incident 2024-05-19]] and the way the decisions list is kept.
What to work on: saying no earlier.
`,
  "Work/How we deploy.md": `---
tags: [work, howto]
---
# How we deploy
1. Merge to main. Tests must be green.
2. The pipeline builds an image and puts it on staging.
3. Click through a booking on staging.
4. Press the release button in the pipeline. It replaces machines one at a time.

## Going back
\`\`\`sh
# find the last good version
harborctl releases --last 5
harborctl rollback <version>
\`\`\`
Database changes are never rolled back. Write them so that the old code still works.
`,
  "Work/Docker networking.md": `---
tags: [work, howto, docker]
---
# Docker networking
Notes from an afternoon I want back.

## Containers can't reach each other
They were on different networks. Compose makes one per project, so two projects never see each other. Create one by hand and mark it external in both files.

\`\`\`sh
# create it once
docker network create shared
\`\`\`

## DNS fails after the laptop sleeps
Restart the bridge: \`docker network prune\`, then bring the stack up again. The VPN client also takes over 172.17.0.0, so I moved the default pool to 10.201.0.0.
`,
  "Work/SQL recipes.md": `---
tags: [work, howto]
---
# SQL recipes
## Find slow queries
\`select query, mean_exec_time from pg_stat_statements order by 2 desc limit 10;\`

## Rows added per day
Group by \`date_trunc('day', created_at)\`.

## Remove duplicates but keep the oldest
Use \`row_number() over (partition by email order by id)\` and delete everything above 1.
`,
  "Work/Interview notes Aylin.md": `---
tags: [work, hiring]
date: 2024-09-10
---
# Interview: Aylin, frontend
Strong on accessibility. Rebuilt a date picker live and explained each trade-off. Weaker on testing, and said so herself.

She asked good questions: how do we decide what not to build, and who is on call?

Recommendation: hire. Tobias agrees. Start in November if she accepts.
`,
  "Work/Interview notes Bastian.md": `---
tags: [work, hiring]
date: 2024-09-12
---
# Interview: Bastian, frontend
Knows every framework, but talked over Tobias twice and could not name a mistake he had made. The take-home was clean.

Recommendation: no.
`,
  "Work/Conference talk idea.md": `---
tags: [work, writing]
---
# Talk: software that works without a signal
Pitch for the autumn conference. Tell the ferry story: the deck, the gloves, the clocks that drift. Three lessons, no framework names.

Deadline for proposals is 1 July. Ask Okan to read it first.
`,
  "Work/Working from home setup.md": `# Working from home setup
- Standing desk from a second-hand office shop, 140 euro.
- The monitor arm squeaks. A drop of silicone spray fixed it.
- Wired headset for calls. The wireless one made me sound like a submarine.
- Lamp behind the screen, not above it, otherwise my eyes hurt by four.
`,

  // ---- journal ------------------------------------------------------------------
  "Journal/2024-01-01.md": `# New year
Slow start. Walked along the canal with Jonne, frost on the reeds. My word for this year is "enough".

Three intentions: swim once a week, call Mum on Sundays, finish the bookcase.
`,
  "Journal/2024-01-21.md": `Woke at three again and lay there going over the budget meeting. That's the fourth night this week. I put the phone in the kitchen, which helped a little.

Swam 40 lengths in the afternoon. Felt like a person again.
`,
  "Journal/2024-02-14.md": `Jonne made dumplings, badly and with great confidence. We laughed until the neighbours knocked. No gifts, as agreed, but there was a card under my pillow.
`,
  "Journal/2024-03-03.md": `Sunday call with Mum. Dad's hip operation is set for the 26th in Zwolle. She is pretending not to be nervous. I'll take the week off to be there.
`,
  "Journal/2024-03-27.md": `Dad is out of surgery and already complaining about the coffee. The surgeon says six weeks on crutches. Slept in my old room, under the glow-in-the-dark stars I stuck to the ceiling when I was nine.
`,
  "Journal/2024-05-20.md": `The day after the outage. Everyone was kind about it, which almost made it worse. I keep seeing the graph drop to zero.

Went for a run instead of opening the laptop. Rain, no music, better.
`,
  "Journal/2024-07-07.md": `Jonne asked whether I actually want to stay in this city. I didn't have an answer ready. I like the light here and the market on Saturday. I don't like that every friend with children has moved to somewhere with a garden.

Not a fight. A real question.
`,
  "Journal/2024-08-16.md": `Back from Lisbon yesterday. Sand in every shoe. Wrote it all up in [[Lisbon 2024]].

I noticed I didn't think about work for nine days. That has not happened since I started there.
`,
  "Journal/2024-10-05.md": `Finished the bookcase! It only took ten months. It leans a little to the left, like everyone in this house.

Grandma would have liked it. She always said furniture should have a story.
`,
  "Journal/2024-11-23.md": `Dark at half past four. I notice the usual heaviness coming back, same as every November. Things that worked last year: the bright lamp at breakfast, walking at lunch, saying yes to dinner invitations even when I don't feel like it.
`,
  "Journal/2024-12-29.md": `# Looking back
Enough was a good word. I kept two of the three intentions: the swimming and the bookcase. The Sunday calls slipped after the summer, and I want to pick them up again.

Best day: the boat to Berlengas. Worst day: 19 May.
Next year's word is still open. Maybe "closer".
`,

  // ---- recipes --------------------------------------------------------------------
  "Recipes/Sourdough bread.md": `---
tags: [recipe, baking]
---
# Sourdough bread
Makes one loaf.

- 450 g flour, 50 g of it wholemeal
- 340 g water
- 100 g active starter
- 10 g salt

Mix, rest for 30 minutes, add the salt. Fold four times over two hours. Shape, then leave in the fridge overnight. Bake at 240 degrees in a closed pot for 25 minutes, then 20 minutes open.

If the crumb is dense, the starter wasn't ready. Drop a spoonful in water: it should float.
`,
  "Recipes/Grandma's lentil soup.md": `---
tags: [recipe, soup, family]
---
# Grandma's lentil soup
Red lentils, two onions, a carrot, a tablespoon of tomato paste, cumin, lemon. Fry the onion slowly, longer than you think. Finish with butter that has gone brown with chili flakes in it.

She never measured anything. I wrote this down in 2019 while she was cooking.
`,
  "Recipes/Weeknight peanut noodles.md": `---
tags: [recipe, quick]
---
# Weeknight peanut noodles
Ten minutes. Peanut butter, soy sauce, rice vinegar, a little sugar and hot water, whisked. Pour over noodles with cucumber and spring onion. Add an egg if it was a long day.
`,
  "Recipes/Lemon drizzle cake.md": `---
tags: [recipe, baking]
---
# Lemon drizzle cake
225 g each of butter, sugar, self-raising flour and eggs, plus the zest of two lemons. 180 degrees, 45 minutes. Prick the top and pour on the juice with 85 g sugar while it is still warm.

Made it for Tobias's birthday. Nothing left by eleven.
`,
  "Recipes/Pickled red onions.md": `---
tags: [recipe, quick]
---
# Pickled red onions
Slice thinly. Heat equal parts vinegar and water with a spoon of sugar and one of salt, pour over, wait an hour. Keeps for two weeks in the fridge.
`,
  "Recipes/Dinner for six.md": `---
tags: [recipe, planning]
---
# Dinner for six
What worked in October: [[Grandma's lentil soup]] to start, a big tray of roast vegetables, [[Lemon drizzle cake]] after.

Remember that Pim can't eat nuts and Sanne doesn't eat meat.
`,

  // ---- reading ----------------------------------------------------------------------
  "Reading/The Overstory.md": `---
tags: [book, fiction]
author: Richard Powers
rating: 4
finished: 2024-02-25
---
# The Overstory
Nine people whose lives are changed by trees. The first half reads like a set of short stories and is the best part. The second half argues with you.

What stayed with me: that a forest talks to itself through its roots. I look at the plane trees outside differently now.
`,
  "Reading/Deep Work.md": `---
tags: [book, nonfiction]
author: Cal Newport
rating: 3
finished: 2023-11-12
---
# Deep Work
Useful idea, padded to book length. Block time for hard thinking and defend it. Treat being reachable as a cost.

I took one thing from it: no messages before ten.
`,
  "Reading/The Left Hand of Darkness.md": `---
tags: [book, fiction]
author: Ursula K. Le Guin
rating: 5
finished: 2024-06-30
---
# The Left Hand of Darkness
An envoy alone on a frozen planet, learning to trust one person. The long walk over the ice is some of the best writing I know.

About loyalty more than about gender, I think. Lent my copy to Okan.
`,
  "Reading/How to Take Smart Notes.md": `---
tags: [book, nonfiction]
author: Sönke Ahrens
rating: 4
finished: 2023-08-03
---
# How to Take Smart Notes
Write one idea per note, in your own words, and link it to others. Don't collect quotes. The value is in the connecting, not in the storing.

This is why the vault looks the way it does. See [[How I use this vault]].
`,
  "Reading/Four Thousand Weeks.md": `---
tags: [book, nonfiction]
author: Oliver Burkeman
rating: 5
finished: 2024-09-01
---
# Four Thousand Weeks
You will never get everything done, so choose what to neglect. Oddly comforting. Read it on the train to Zwolle in two sittings.

Try: decide in advance what you will be bad at this season.
`,
  "Reading/Reading list.md": `---
tags: [list]
---
# Reading list
- Piranesi
- The Dispossessed
- Braiding Sweetgrass
- Something about the history of salt
- The new Zadie Smith

Finished ones move to their own note.
`,

  // ---- travel -------------------------------------------------------------------------
  "Travel/Lisbon 2024.md": `---
tags: [travel, portugal]
date: 2024-08-15
---
# Lisbon 2024
Nine days with Jonne, 6 to 15 August. We stayed in a small flat in Graça with a view of the river if you leaned out.

## What we did
- Rode tram 28 once, early. After ten it is a sardine tin.
- The tile museum. I could have stayed all day.
- A day trip to Berlengas by boat from Peniche. Two people were seasick, neither of them us. Water so clear that the boats seemed to hang in the air.
- Swam at Praia da Adraga, where the waves are not joking.

## Food
Grilled sardines on a plastic chair in Alfama. Pastel de nata from Manteigaria, better than the famous place and with no queue. A disappointing dinner near Rossio, where the menu had photos: our own fault.

## Practical
- The airport metro takes 25 minutes and costs under two euro.
- Bring proper shoes. The pavement is polished stone, and I fell once.
- Book the boat two days ahead and take the morning one. Wind comes up after lunch.
- See [[Packing list]] for what I actually used.

## If we go back
Stay longer in Peniche, skip Sintra in August. Look for the bakery with the green door.
`,
  "Travel/Norway by train 2023.md": `---
tags: [travel, norway]
date: 2023-06-20
---
# Norway by train 2023
Oslo to Bergen in one long day. Sit on the left. Snow in June on the plateau at Finse.

Expensive: 14 euro for a beer in Bergen. We cooked in the hostel most nights.

The best thing cost nothing: Mount Ulriken on foot at ten in the evening, still light.
`,
  "Travel/Weekend in Ghent.md": `---
tags: [travel, belgium]
date: 2023-10-14
---
# Weekend in Ghent
Two hours and a bit by train. The altarpiece is worth the ticket. Vegetarian day is on Thursday, but the city is easy for Sanne on any day.

Slept badly: the bells ring every quarter of an hour.
`,
  "Travel/Packing list.md": `---
tags: [travel, list]
---
# Packing list
- Passport, bank card, the small first-aid kit
- Two pairs of shoes, one of them already worn in
- Swimwear, thin towel
- Earplugs, always earplugs
- Phone charger and the adapter
- One book on paper
`,
  "Travel/Japan ideas.md": `---
tags: [travel, japan, someday]
---
# Japan ideas
Not before 2026. Jonne wants to see Naoshima, I want the old post road between Magome and Tsumago. April is lovely and full, late October is quieter.

A rail pass only pays off from three long rides. Save about 4,500 euro for the two of us.
`,

  // ---- home, health, money ---------------------------------------------------------------
  "Home/Boiler.md": `---
tags: [home, manuals]
---
# Boiler
Model Remeha Tzerra 28c. The service contract is with Van Dijk, serviced every October.

- Code 0.7 means low pressure. Top up to 1.6 bar with the grey hose under the sink. Close both taps afterwards.
- If the shower goes cold after five minutes, it is the heat exchanger. Call them.
`,
  "Home/Balcony plants.md": `---
tags: [home, garden]
---
# Balcony plants
Faces north-east, wind from the canal.

- Ferns and hostas are happy.
- Basil died twice. Give up on basil.
- The tomatoes gave four tomatoes. Four.
- Water in the evening, not at noon. Feed every second week from April.
`,
  "Home/Bookcase project.md": `---
tags: [home, project]
created: 2024-01-06
---
# Bookcase project
Oak planks from the demolition yard, 90 euro. 210 cm high, five shelves.

1. Sand down to grain 120. Wear a mask, the old varnish is nasty.
2. Pocket holes instead of dowels, my dowels never line up.
3. Fix it to the wall, the floor slopes 8 mm.
4. Two coats of hard wax oil, a day between them.
`,
  "Home/Who to call.md": `---
tags: [home, list]
---
# Who to call
- Leaks: Van Dijk, also on Saturdays
- Electrics: Hoekstra, ask for the older one
- Locked out: the neighbours at number 14 have a spare key
- Bikes: the shop under the bridge
`,
  "Health/Sleep log.md": `---
tags: [health, sleep]
created: 2024-01-22
---
# Sleep log
| Week | Average | Notes |
|---|---|---|
| 4 | 5h 40 | Budget worries, phone in bed |
| 5 | 6h 10 | Phone stays in the kitchen |
| 6 | 6h 50 | No coffee after noon |
| 7 | 7h 05 | Swimming on Tuesday and Sunday |

Biggest effect: caffeine. Second: the pool. Melatonin did nothing for me.
`,
  "Health/Physio exercises.md": `---
tags: [health]
date: 2024-04-09
---
# Physio exercises for my shoulder
From the physiotherapist, after the pain from too much front crawl.

- Rubber band rows, 3 times 12
- Wall slides, slowly
- No lifting above the head for four weeks

Better after three weeks. Breaststroke is fine in the meantime.
`,
  "Health/Dentist.md": `---
tags: [health]
date: 2024-10-30
---
# Dentist
Small cavity upper left, filled the same day. She thinks I grind my teeth at night and suggested a guard, 280 euro. Insurance pays 75 percent. Next check in April.
`,
  "Money/House fund.md": `---
tags: [money, home]
---
# House fund
Target: 40,000 euro by the end of 2026. Now at 23,500.

- 650 a month by standing order on the 25th
- Holiday pay goes in whole
- Jonne puts in the same

The bank said we could borrow around 310,000 on both incomes. Look outside the ring road first.
`,
  "Money/Subscriptions.md": `---
tags: [money, list]
---
# Subscriptions
- Pool, 34 a month. Keep.
- Newspaper at weekends, 19. Keep.
- Two streaming services, 25 together. Cancel one after the summer.
- Cloud storage, 3. Keep.
- The language app, 12. Cancelled in March, I never opened it.
`,
  "Money/Tax return 2023.md": `---
tags: [money]
date: 2024-04-02
---
# Tax return 2023
Filed on 2 April. 412 euro back. Deductible this time: the study costs for the sailing licence? No, they rejected that. Donations yes.

Next year: keep the receipts in one folder from the start.
`,

  // ---- people, ideas, learning ---------------------------------------------------------------
  "People/Jonne.md": `---
tags: [people]
---
# Jonne
Birthday 9 November. Allergic to penicillin. Loves tiles, ferries and bad puns.

Gift ideas: the lino cutting set, tickets for the puppet theatre, a proper raincoat.
`,
  "People/Okan.md": `---
tags: [people, work]
---
# Okan
Joined in autumn 2023. Two daughters, supports Trabzonspor. Learns fastest by breaking things. Has my copy of [[The Left Hand of Darkness]].
`,
  "People/Dad.md": `---
tags: [people, family]
---
# Dad
Ask him about the winter of 1963 and the sledge. New hip since March 2024. Size 45 shoes. Pretends not to like cats.
`,
  "Ideas/Ferry crossing board game.md": `---
tags: [ideas]
---
# Ferry crossing board game
Two to four captains, one narrow channel. You load cars and passengers in secret, then the tide card decides who sails first. Greedy captains run aground.

Test it with paper cars before drawing anything.
`,
  "Ideas/Neighbourhood tool library.md": `---
tags: [ideas, someday]
---
# Neighbourhood tool library
Everyone on this street owns a drill and uses it twice a year. One shed, a shared list, a small deposit. Ask the housing association about the empty bike cellar.
`,
  "Ideas/Essay on enough.md": `---
tags: [ideas, writing]
created: 2024-07-20
---
# Essay on enough
Start with the ferry that only sails when it is full. Then the year I measured everything. The turn: growth is a habit, not a need.

Quotes to check: Burkeman on neglecting things on purpose. See [[Four Thousand Weeks]].

Ending? Perhaps the bookcase that leans.
`,
  "Learning/Sailing licence.md": `---
tags: [learning, sailing]
date: 2023-09-16
---
# Sailing licence
Passed the theory with 46 of 50. Practical exam on the Loosdrecht lakes in a force 5, which was more than I asked for.

## Remember
- Red to red, green to green, and in doubt slow down.
- Reef before you think you need to.
- A boat under sail gives way to a large ship in a narrow channel, whatever the rules in your head say.
`,
  "Learning/Portuguese basics.md": `---
tags: [learning, portuguese]
created: 2024-05-28
---
# Portuguese basics
- Queria um café, se faz favor. I would like a coffee, please.
- Onde fica...? Where is...?
- A conta, por favor. The bill, please.

The nasal sounds are the hard part. "Pão" and "pau" are not the same, as the baker made clear.
`,
  "Learning/Piano practice.md": `---
tags: [learning, music]
---
# Piano practice
Satie, Gymnopédie no. 1, hands together at half speed. Fifteen minutes a day beats two hours on Sunday. The left hand jumps are easier with closed eyes.

Teacher: Mrs. de Wit, every other Wednesday.
`,
  "How I use this vault.md": `---
tags: [meta]
---
# How I use this vault
One idea per note. Journal entries are named after the day. Folders are for the kind of thing, tags for the subject.

Every Sunday I move loose thoughts into proper notes and link them. If a note has no links after a month, it probably isn't worth keeping.
`,
  "Inbox.md": `# Inbox
- Ask Hoekstra about the socket behind the washing machine
- Birthday card for Sanne
- Is C++ still taught in schools? Okan's eldest wants to learn to program
- Return the ladder
- #followup the housing association about the cellar
`,
  "Work/Harbor/Support log.md": `---
tags: [work, harbor, support]
created: 2024-03-12
---
# Support log
What passengers and crews ran into, and what we did about it. One entry per kind of problem, not per person.

## Tickets
- **Ticket email never arrives.** Nearly always a typo in the address. We now show the ticket on the last page as well, and the passenger can correct the address there. Mails about this went from nine a week to one.
- **Ticket on a cracked screen won't scan.** The crew can type the eight characters under the code. They didn't know that, so it is on the reference card now.
- **Someone bought for the wrong day.** Changing the day is free until two hours before departure. The button was there but looked like a heading. Tobias made it look like a button.
- **Two tickets instead of one.** People pressed twice while the bank was slow. The second press is ignored now. We refunded eleven of these by hand in March.
- **A group of 30 wants one ticket.** Not possible yet. For now the office makes a list and the crew ticks names off. Mirela wants this before the school trips in September.

## Payments
- **Bank says paid, we say open.** The message from the bank can take ten minutes. The page now says so, instead of asking for the money again.
- **Belgian cards refused.** Bancontact was switched off in the account. Switched on 21 March.
- **Company wants an invoice with a purchase number.** Added a free text field. Finance at Nordvik is happy, which is rare.

## On board
- **Scanner says "too early".** The clock on that handheld was four minutes behind. We widened the window to fifteen minutes on both sides.
- **Scanner battery dies in the cold.** Crew keep a spare inside the jacket. Not something we can fix, but it is in the training now.
- **Dogs.** Every company has a different rule, and passengers ask us. We added one line per company under the timetable.
- **Bicycles.** Same story as dogs, but with a limit per sailing. The limit is a number the office can change without us.

## Office
- **Departure cancelled because of fog.** The office had to cancel every booking one at a time. Now there is one button, and everyone gets a message with a choice between another sailing and their money back.
- **Wrong totals on Monday morning.** The report counted Sunday twice when the clocks changed. Fixed by storing times in UTC, as we should have done from the start.
- **Someone left the company.** Accounts are closed by the office now. This is the same gap that later caused trouble with the certificate job.

## Patterns
Most questions are about knowing what happens next, not about something broken. Every time we wrote one clear sentence in the right place, the mails stopped. Out of 140 mails in the first month, 88 were about the same five things.
`,
  "Learning/Sailing course notes.md": `---
tags: [learning, sailing]
date: 2023-07-15
---
# Sailing course notes
Eight Saturdays with instructor Femke, May to July 2023.

## Day 1: ropes and names
Port is left, starboard is right. The sheet is a rope and not a sail, which nobody warns you about. Learned the bowline, the figure of eight and the clove hitch. Practised them on the train home and got looks.

## Day 2: leaving and arriving
Leaving the jetty is easy and arriving is hard. Come in slower than feels right. Everyone needs one job, said out loud before you get close. I hit the jetty once, gently.

## Day 3: points of sail
Close-hauled, reaching, running. The boat is fastest on a reach, not with the wind straight behind. If the front of the sail flaps, pull in the sheet or turn away from the wind.

## Day 4: tacking and gybing
Tacking takes the bow through the wind and is safe. Gybing takes the stern through and the boom comes across like a door in a storm. Say it, duck, control the sheet. Femke has a scar and tells the story well.

## Day 5: man overboard
Throw something that floats, keep one person pointing, never take your eyes off. Come back into the wind with no speed. We used a fender called Kees. We lost Kees twice and rescued him four times.

## Day 6: weather
A falling barometer and high, thin cloud from the west: rain within a day. Wind picks up before a shower and turns with it. The forecast gives averages, and gusts can be half again as strong. If you are asking whether to reef, you should have done it already.

## Day 7: charts and buoys
Red on the left when coming in from the sea. Depths are at the lowest tide, so there is usually more. Tide tables are in standard time, add an hour in summer. We planned a route around two sandbanks and Femke moved one of them, to make a point.

## Day 8: on our own
Three hours without help. We argued, anchored, ate soup, made up and came home before the rain. Best day of the summer so far.

## For the exam
Rules of the road, lights at night, fire on board, and the knots with your eyes closed. Bring your own life jacket and a pencil.
`,

  // ---- notes that only make sense with their name ---------------------------------------------
  "Home/Smoke alarm.md": `---
created: 2025-02-01
---
Twist left to take it down. A nine volt goes in, flat side first. Hold the middle for ten seconds until it chirps twice.

Done in February, so again next winter.
`,
  "Money/Car insurance.md": `---
created: 2025-02-08
---
We chose the second option: 41 a month, the first 300 is for us. Both of our names are on it. It ends on 1 October, and they want to hear from us a month ahead.
`,
  "Travel/Camping gear.md": `---
created: 2025-04-19
---
Two are still at Pim's. The rest is in the blue crate under the stairs. Check the zip before we leave, it stuck last time.
`,
  "Health/Hay fever.md": `---
created: 2025-04-26
---
One in the morning, from the middle of April until July. The ones from the supermarket work just as well and cost a third. Not together with grapefruit.
`,
  "Home/Bicycle lock.md": `---
created: 2025-03-15
---
Start at the white mark. Right to 14, left past it to 32, right to 7. Pull hard, it sticks when it is cold.
`,
  "Work/New laptop.md": `---
created: 2025-01-20
---
The grey one, 16 inch. Ordered on the 3rd, and Tobias signs for it. The old one goes back to the office in the same box.
`,
};

export default notes;

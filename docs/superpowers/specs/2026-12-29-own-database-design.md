# askvault 2: a real server, your own database, and Google accounts

Status: approved by the owner on 29 December 2026, with joining open to everyone. This replaces the first draft of the same day, which had no server.

## What the owner asked for

- Only reading the notes folder stays in the browser. Everything else goes into a database.
- Each person brings their own database, of any common kind, through Prisma.
- A full server, with as much as possible moved to it.
- Google accounts, and a proper home for the API key.
- A fresh start: nothing saved by today's version is carried over.

## Now and future

| | Now | Future |
|---|---|---|
| Where the app runs | All in Chrome | Screens in the browser, the work on the askvault server |
| Sign-in | None, a passphrase per browser | Google account |
| Chats, reports, prompts, settings | In one Chrome profile, readable | Your database, encrypted |
| API key | In Chrome, locked with a passphrase | On the server, encrypted. Never sent back to the browser |
| Calls to the models | From your browser | From the server |
| Search index | In Chrome, with the text of your notes | On the server, from an encrypted copy of your notes in your database |
| Notes folder | Read by Chrome, never written | The same. Changed notes are also copied to the server |
| Left-out folders | Never sent to a model | Never leave your computer at all |
| Database | Optional second copy, Turso only | The main copy: Postgres, MySQL, MariaDB, SQL Server or SQLite (Turso) |
| Closing the tab during an answer | The answer stops | It finishes and is there when you return |
| Thorough reading | Needs the tab open | Runs with the laptop closed |
| Browsers | Chrome on a computer only | Firefox, Zen, Safari, Chrome and Edge |
| Other devices | One Chrome per computer | Same chats everywhere, also on a phone. The folder is needed only to pick up changed notes |
| Who can read your data | You, and whoever has that Chrome profile | You. The database company can't. Whoever runs the askvault server technically could |

## Goals

1. Your database holds everything you make in askvault, and askvault opens the same on any device.
2. No key, database address, chat or note stays in the browser.
3. Answers and readings don't depend on an open tab.
4. One code for every supported database.

**Not goals:** writing to the vault, moving old data over, sharing chats between people, a desktop app.

**It has failed if** one person can ever see another's data, a left-out folder reaches the server, or a chat is lost without a word.

## Approaches

| Option | Trade-off | |
|---|---|---|
| Server inside today's Vercel project | One project, one release. A single call may last 5 minutes, so long readings run in steps | **Chosen** |
| Separate server that is always on | No time limit. A monthly bill and a machine to look after | Later, if ever needed |
| No server (first draft) | Nobody else handles your data. Reaches only Neon and Turso, and stops with the tab | Set aside by the owner |

For search:

| Option | Trade-off | |
|---|---|---|
| Today's search engine, run on the server | Same results on every database, and contents stay encrypted. Loads your notes after a pause in use | **Chosen** |
| The database's own search | Faster for huge vaults. Different on each database, and contents must be readable there | Set aside |

## What was tested first

| Question | Result |
|---|---|
| Does one Prisma model work for several databases? | Yes, with Prisma 7.10. Real Postgres 17, MySQL 8 and SQLite ran the same code: of two saves at once exactly one won, and a 1 MB item came back intact |
| Is it fast enough? | 3,000 encrypted-size notes (9 MB) were written in 0.4 to 0.5 s and read in 0.1 s, on this Mac without a network |
| SQL Server? | Prisma makes the client and tables for it. **Not run against a real one yet** |
| MongoDB? | No. Prisma 7 doesn't support it, and Prisma 8 only as a preview |
| Why not Prisma 8? | Only Postgres is finished there. The sign-in library also supports Prisma up to 7 |
| How long may the server work? | 5 minutes per call on Vercel's free plan. Vercel Workflows has no limit in total, with 50,000 events a month included |
| Building the search index | 1.2 s for 3,008 notes and 3.3 s for 10,008, measured in Chrome with today's engine |

## Design

### 1. Four parts

- **Browser:** the screens, and reading the notes folder.
- **askvault server:** accounts, keys, models, search, web search, Thorough and costs. Next.js routes in today's project.
- **Accounts database,** one for the whole site, set up by the owner: who has an account, sign-ins, and each person's encrypted API key and database address. No chats and no notes.
- **Your database:** everything else.

### 2. Accounts

- "Continue with Google", through Better Auth. askvault asks only for name and email address, nothing in Drive or Gmail.
- A work or school account gets a notice: its administrator can close it. A personal account is suggested.
- You stay signed in for 7 days. With "This isn't my own computer" it ends after 12 hours, or earlier when Chrome closes. Settings has "Sign out everywhere".
- **Who may join:** anyone with a Google account, from the first day (decided by the owner). One value in the server's settings, `SIGN_UPS=closed`, stops new accounts without affecting the ones that exist.
- Because strangers can join, sign-in shows in plain words what the server can see, a privacy page says what is kept and how to delete it, and each account may try only a few database addresses an hour.
- "Delete my account" removes the account and keys, and asks whether to empty your database too.

### 3. How your data is protected

- Each person gets a random data key. Everything askvault writes to your database is encrypted with it, so the database company sees only kinds, sizes and times.
- The data key, API key and database address are encrypted with a master secret that exists only in the server's settings. A stolen copy of either database is useless without it.
- The browser never gets the API key or address back, only their last four characters.
- The server takes your database from your sign-in, never from anything the browser sends. A test tries to reach another person's data through every route.
- A database address must be a public one and use an encrypted connection. Internal addresses are refused, also after a redirect or name change.
- Logs hold no contents, keys or addresses. Error texts from databases are cleaned first.
- **What this means:** today nobody but you handles your data. With a server, your notes and chats pass through it readable for a moment, and whoever holds the master secret could decrypt them. The About page and README will say so.

### 4. Your database

- You paste its address. The server recognises the kind, tests the connection, and shows which tables it will add before adding them. There is a short guide for a free Neon database.
- Supported: **Postgres** (also Neon and Supabase), **MySQL and MariaDB** (also PlanetScale), **SQL Server**, and **SQLite through Turso**. Each kind is only offered once the tests pass against a real one.
- The database must be reachable from the internet. One that runs only on your laptop isn't.
- Items: chat, message, report, reading progress, note, vectors, prompt, setting, vault, picture. Each has a version, so a save based on an old one is refused and repeated on the new one.
- Messages are items of their own and only the server adds them. Two devices can't overwrite each other's chat.
- "Move to another database" copies everything and checks the count before switching. Export stays.
- If the database can't be reached, askvault says so and keeps a finished answer on the screen with Save again and Download.

### 5. Your notes

> **On hold, 29 December 2026.** The owner is deciding whether notes are copied to the database at all, or stay in the browser. Nothing in parts 5 to 8 that depends on it is built until then.

- Two ways to pick up notes, behind one interface, and both only read:
  - **Chrome and Edge** keep a link to the folder. When askvault opens and when you return to the tab, changed notes are sent by themselves.
  - **Firefox, Zen and Safari** can't keep such a link. There you choose the folder with the ordinary folder upload, or drop it on the window, and choose it again when you want changes picked up. A button says when that last happened. Chrome's way isn't available there, and no website can change that.
- In both, askvault compares first and sends only the notes that are new or changed.
- Before the first copy, a screen shows the folders, how many notes each has, and which are left out. Nothing is sent before you confirm.
- **Left-out folders are filtered in the browser, before sending.** The server checks again. Leaving out a folder later deletes its copy, its vectors and its place in search.
- If the list of left-out folders can't be loaded, nothing is sent.
- On another computer askvault recognises the vault by name and contents, and asks when it isn't sure.
- On a phone, or without the folder, you ask about the last copy, in any browser. The date of that copy is shown.
- Pictures and PDFs in the vault are sent only when you attach them.

### 6. Search

- The same engine as today, with the same tests for quality, running in the server's memory. It stays ready between questions and is loaded again after a pause.
- Search by meaning stays optional and asks first. Vectors are saved, so each note is paid for once.
- Tested up to 10,000 notes.

### 7. Chat

- The server calls OpenRouter with your key and streams the answer. It saves every few seconds and finishes when the tab is closed. Stop still works, from any device.
- Retries, plain error messages, web search, costs before and after sending, effort, linked notes and per-chat models work as now.
- **Connect OpenRouter** makes a key for askvault only, with a suggested limit of $10 and an end after 90 days. Pasting a key stays possible.

### 8. Thorough

- Runs as a Vercel Workflow, in steps of a few notes each. A failed step is repeated, and notes already paid for are skipped.
- Steps pass only numbers of items, so no note text ends up in Vercel's own records.
- Your spending limit is checked by the server before each step.

### 9. The browser keeps

The sign-in cookie (scripts can't read it), the link to your folder, panel sizes, and the public list of models. Everything else is marked not to be stored. The page talks only to askvault itself, also for the list of models. The test for this searches the files of a whole Chrome profile for marked words after a session.

### 10. Today's data

On the first visit, askvault says what the old version left in this browser and offers Export and Delete. It never deletes by itself, because other people use the site.

## Order of work

All on a separate branch. **The live site stays as it is until stage 5 is done and checked.**

1. **Foundation:** accounts, the database layer for all kinds, encryption, chats and settings.
2. **Models:** chat, web search, costs and Connect OpenRouter on the server.
3. **Notes:** copying, left-out folders, search.
4. **Thorough** in the background.
5. **Switch over:** all screens connected, phone layout, old data notice, About and README, security review. Then live.
6. **Memory,** with a design of its own.

## What the owner has to set up

- A free Neon project for the accounts database, and one for their own data. Personal account.
- A Google sign-in client. Personal account.
- Four values in the Vercel project's settings: the accounts database address, the two Google values and the master secret. Losing the master secret means everyone's data can't be opened, so it needs a safe copy.

The first is needed after stage 1, for a trial. Claude gives exact steps. No secret goes into the chat or the repository.

## Calls made by Claude, accepted with the plan

1. An encrypted copy of the notes goes to your database. Without it, search would stay in the browser, and phones and closed laptops wouldn't work.
2. No passphrase any more. It would stop the server from working while you are away.
3. Prisma 7 instead of 8, and no MongoDB.

## For the builder

- Next.js 15.5 and AI SDK 6 stay. Changing them is separate work.
- One Prisma template makes four schemas, clients and sets of table statements. Text keys need a length on MySQL and SQL Server. Each database notes which set it has.
- Connections: at most 3 per person, closed when idle.
- `lib/engine/core.ts` and `indexer.ts` take a folder today. They get a source of notes instead: the folder in the browser, stored notes on the server. The browser keeps only the walk through the folder.
- `lib/agent.ts`, `lib/analysis`, `lib/web-search.ts` and the calls to OpenRouter move behind server routes. `lib/analysis/lock.ts` and `lib/storage` go, and so do the passphrase parts of `lib/secrets.ts` and the gate.
- Copies of notes are sent compressed, in parts below Vercel's limit of 4.5 MB.
- Tests run on SQLite for every change, and on real Postgres, MySQL and SQL Server before a release.

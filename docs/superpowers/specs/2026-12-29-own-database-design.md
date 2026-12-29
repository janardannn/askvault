# askvault 2: Google accounts, your own database, and notes that stay on your computer

Status: approved by the owner on 29 December 2026. Rewritten the same day after the owner decided that note files are never uploaded, while chunks, embeddings and a memory graph go into the database, encrypted.

## What the owner decided

- Anyone with a Google account can join, from the first day.
- Each person brings their own database, of any common kind, through Prisma.
- Chats, reports, learnings, memories, embeddings, prompts and settings go into that database.
- The API key gets a proper home on the server.
- **Note files never leave the computer.** The model reads them through the browser, a part at a time, as today.
- **Chunks are kept in the database, encrypted with a passphrase of the person's own.** Built right after the local version.
- **A memory graph** is kept there too: central themes with branches, connected like notes in Obsidian. Encrypted, and built after the chunks.
- In a browser that can't read the folder, chats go on, and askvault says clearly that the model can't see the notes as they are now.
- Chrome comes first. Firefox and Zen work if that costs nothing in Chrome.
- A fresh start: nothing saved by today's version is carried over.

## Now and future

| | Now | Future |
|---|---|---|
| Sign-in | None, a passphrase per browser | Google account |
| Chats, reports, prompts, settings | In one Chrome profile, readable | Your database, encrypted |
| Embeddings | In one Chrome profile | Your database, encrypted, so each note is paid for once |
| API key | In Chrome, locked with a passphrase | On the server, encrypted. Never sent back to the browser |
| Calls to the models | Straight from your browser | Through the server, which adds your key and keeps nothing |
| Notes | Read by the browser | The same |
| Search index and chunks | Saved in Chrome, with the text of your notes | In the browser's memory while askvault is open, gone when you close it |
| Note text inside saved chats | Saved in full | Left out. Read again from your folder when you open the chat |
| Thorough | Needs the tab open | The same |
| Browsers | Chrome on a computer | Chrome and Edge remember the folder. In Firefox, Zen and Safari you choose it each time |
| Phone, or without the folder | Nothing | Read and go on with chats, with a clear notice. With the passphrase, the model can search the saved chunks, but not the latest edits |
| Memory | None | A graph of themes and branches, in your database, encrypted |

## Goals

1. Your database holds everything askvault makes, and askvault opens the same on any computer.
2. No key, database address, chat or note stays in the browser's storage.
3. No note file is stored anywhere but in your folder. Chunks are stored only in a form that nobody can read without your passphrase.
4. One code for every supported database.

**Not goals:** writing to the vault, moving old data over, sharing chats, a desktop app, answering while the tab is closed.

**It has failed if** one person can see another's data, readable text of a note is found in a database or a log, a left-out folder reaches a model, or a chat is lost without a word.

## Approaches

| Option | Trade-off | |
|---|---|---|
| Notes and search in the browser, everything else on the server, chunks locked with a passphrase | Notes stay private. Thorough needs the tab, and a forgotten passphrase means making the chunks again | **Chosen by the owner** |
| Copy of all notes that the server can open | Works everywhere, also with the laptop closed. The server could read all notes | Refused by the owner |
| No server | Nobody else handles your data. Reaches only Neon and Turso, and the key stays in the browser | Set aside by the owner |

## What was tested first

| Question | Result |
|---|---|
| One Prisma model for several databases? | Yes, Prisma 7.10. Real Postgres 17, MySQL 8 and SQLite ran the same code: of two saves at once exactly one won, and a 1 MB item came back intact |
| SQL Server? | Prisma makes the client and tables. **Not run against a real one yet** |
| MongoDB? | No. Prisma 7 doesn't support it, and Prisma 8 only as a preview |
| Google sign-in, Prisma and all four kinds in one Next 15.5 build? | Yes. Built and started, the sign-in leads to Google, and a request from another website is refused |
| Reading the folder again each time? | 1.2 s for 3,008 notes and 3.3 s for 10,008, in Chrome |

## Design

### 1. Three places

- **Browser:** screens, the folder, the search engine, and the assistant's steps. The engine's index lives in memory only.
- **askvault server:** accounts, keys, the way to the database, and the way to OpenRouter. Next.js routes in today's Vercel project.
- **Two databases:** the *accounts database*, one for the whole site, with names, sign-ins, and each person's encrypted key and database address. And *your database*, with everything else.

### 2. Accounts

- "Continue with Google", through Better Auth. Only name and email address. Google's own tokens aren't kept.
- **After the first sign-in comes "Set up your askvault",** one page with a step for each thing, and a mark on those that are done:
  1. Your database: address, what will be added, yes.
  2. OpenRouter: connect, or paste a key.
  3. Your notes: the folder, and folders to leave out.
  4. Your passphrase, for the chunks and the memory (comes with stage 5).
  5. How it should answer: model, thinking effort, answer style, search by meaning.
- Only 1 and 2 are needed to start, the rest can be skipped. Everything is saved to the account or your database at once, so closing the page loses nothing, and all of it can be changed in Settings.
- The passphrase is the only thing that is never saved. The page says that it can't be recovered.
- A work or school account gets a notice: its administrator can close it, so a personal account is better.
- Signed in for 7 days. With "This isn't my own computer", 12 hours, or until the browser closes. "Sign out everywhere" in settings.
- `SIGN_UPS=closed` in the server's settings stops new accounts.
- "Delete my account" removes the account and keys, and asks whether to empty your database too.

### 3. Protection

- Each person gets a random data key. Everything written to their database is encrypted with it (AES-256-GCM, bound to its kind and number, so two items can't be swapped). The database company sees kinds, sizes and times.
- The data key, API key and address are encrypted with a master secret that exists only in the server's settings.
- The browser gets back only the last four characters of the key, and the kind and host of the database.
- The server finds your database through your sign-in, never through anything the browser sends. A test tries to reach another person's data through every route.
- Changes are only accepted from askvault's own pages.
- A database address must be public and encrypted on the way. The server looks the name up itself, refuses internal addresses, and connects to exactly the address it checked.
- Each account may try 10 database addresses and 10 keys an hour.
- Logs hold no contents, keys or addresses. Texts of database errors are replaced by our own sentences.
- **Said openly on the sign-in page, About and README:** what an answer needs passes through the server readable for a moment, and whoever holds the master secret could decrypt chats. Embeddings aren't text, but parts of a text can be guessed from them, so they are encrypted as well.

### 4. Your database

- You paste its address. The server recognises the kind, tests it, shows which three tables it will add, and adds them after your yes. A short guide leads to a free Neon database.
- **Postgres** (also Neon, Supabase), **MySQL and MariaDB** (also PlanetScale), **SQL Server**, **SQLite through Turso**. A kind is offered only once the tests pass against a real one.
- It must be reachable from the internet.
- Items: `chat`, `report`, `progress`, `picture`, `setting`, `vault`, later `memory` and `chunk`. Each has a version. A save based on an old version is refused, and the browser repeats its change on the new one.
- A deleted item leaves a mark, so that another tab can't bring it back.
- Embeddings are kept in packs, by model.
- "Move to another database" copies everything and checks the count before switching.
- If the database can't be reached, askvault says so, keeps what isn't saved in memory, tries again, and offers a download.

### 5. What a saved chat holds

- Questions and answers in full, web pages, costs, and pictures and files that you added from outside the vault.
- For notes: path, lines and a fingerprint, **not the text**. This covers what the tools found, what you linked, and text selected in a note.
- When a chat is opened where the folder is, askvault reads those places again. If the fingerprint no longer fits, the place shows "changed since", and the model is told to read it again if it needs it.
- An answer that quotes your notes contains those quotes. So do a report's findings. These are the learnings, and they are saved.

### 6. The folder

- Chrome and Edge keep a link to it. The browser asks for permission again when it wants to.
- Firefox, Zen and Safari can't keep one. You choose the folder each time, or drop it on the window. Their button may say "Upload". askvault says beside it that nothing is uploaded.
- On another computer askvault recognises a vault by its name and a sample of its paths, kept as fingerprints. When unsure it asks, and leaves out whatever any other vault leaves out until you have answered.
- If your settings can't be loaded, no folder is opened, because the left-out folders wouldn't be known.
- "Continue without notes" opens your chats. **A line above the message box stays there as long as that is so:** "The model can't read your notes here. Open askvault in Chrome on the computer that has them." The assistant is told the same, so it doesn't guess.

### 7. Models

- The browser asks the server, and the server adds your key and passes the answer on as it comes. Only the addresses askvault needs are passed on. One step of an answer may take up to 5 minutes.
- **Connect OpenRouter** makes a key for askvault only, with a suggested limit of $10 and an end after 90 days. Pasting a key stays possible.
- Search by meaning stays optional and asks first, because it is the one thing that sends the text of all notes to a company once, through the server, which doesn't keep it.
- The list of models comes from the server too, so the page talks only to askvault.

### 8. The browser keeps

The sign-in cookie, which scripts can't read, the link to the folder, and panel sizes. The test for this searches the files of a whole Chrome profile for marked words after a session.

### 9. Chunks, locked with your passphrase (stage 5)

- A passphrase of your own, apart from Google, which never gives askvault a password. It is asked for once per browser session and never sent.
- The browser makes a key from it, encrypts each chunk, and sends the result. Neither the database nor the server can read what is saved.
- Left-out folders are never part of it. Leaving a folder out later deletes its chunks.
- On a phone or in Firefox without the folder, the browser fetches the chunks, opens them with the passphrase, and searches them in memory. A notice gives the date of the last update.
- A forgotten passphrase can't be recovered. The chunks are then made again from the folder.
- What an answer needs still passes through the server readable, as in part 7.
- Together the chunks hold the full text of the notes. So the first time, askvault says that, and sends nothing before a yes.

### 10. Memory (stage 6)

- A graph: a few central themes about you and your work, with branches, and links between branches that belong together. Every model gets the parts that fit the question.
- Each point says which chat or note it came from. You can see, change and delete all of it.
- Encrypted like chunks. It gets a short design of its own first.

### 11. Today's data

On the first visit askvault says what the old version left in this browser and offers Export and Delete. It never deletes by itself.

## Order of work

On a separate branch. **The live site stays as it is until stage 4 is done, checked, and set up.**

1. **Server:** accounts, encryption, the database layer, the way to OpenRouter.
2. **Browser:** chats, reports, settings and embeddings saved through the server, chats without note text, the index in memory.
3. **Screens:** sign-in, connecting, settings, all browsers, phone.
4. **Checks:** real databases, Chrome, security review, About and README. Then live.
5. **Chunks,** locked with the passphrase.
6. **Memory graph,** after a short design of its own.

## What the owner has to set up

- A free Neon project for the accounts database, and one for their own data. Personal account.
- A Google sign-in client. Personal account.
- Four values in Vercel: `ACCOUNTS_DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MASTER_SECRET`. Losing the last one means nobody's data can be opened again, so it needs a safe copy.

No secret goes into the chat or the repository.

## Calls made by Claude

1. No passphrase for the API key any more. The server has to use it.
2. The assistant's steps stay in the browser, because its tools read the notes there.
3. Prisma 7 instead of 8, and no MongoDB.
4. The copies in a folder or in Turso, from today's version, go. Your database takes their place, and Export stays.

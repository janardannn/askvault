# askvault

Ask your Obsidian vault questions in plain language, and see exactly which notes
the answer came from. You sign in with Google, and bring your own
[OpenRouter](https://openrouter.ai) key and your own database.

**Your notes never leave your computer as files.** They are read, indexed and searched
inside your browser. Your chats are locked with your passphrase before they leave it, and
saved in the database that belongs to you.

## What it does

- **Ask.** Finds the right sections of your notes, answers, and opens each source
  at the lines it used. Limit a question to folders, tags or dates.
- **Say exactly what you mean.** `[[` links a note, or one heading or block of it, and
  its text goes with the question. `@` is for folders, dates, earlier chats and reports,
  and `#` for tags. You can also select text in an open note and ask about just that,
  include the notes a note links to, or have the answer use only what you linked.
- **Add pictures and files** from the vault or your computer. PDFs are read in the
  browser, so they work with every model. A scanned one has no text, so its first 8
  pages are sent as pictures, if the model can see.
- **See the cost before you send.** As soon as you type, the box shows roughly what sending
  it costs, with everything that goes along: your question, what you linked, the chat so far,
  and askvault's own instructions. Click it for the size of each part and every linked piece.
  Once it is sent, the real number stays under your question, and a click shows what
  sending, looking things up and writing the answer cost. Settings, Models has a switch that
  hides every price in chats. Then you only see tokens.
- **Small markers instead of long paths.** Where an answer names a note, you see a small
  marker. Hold the mouse over it for the full path, and click it to open the note at that line.
- **Search the web**, off until you press Web on the message box. Every search is shown in
  the chat with its exact words, and the pages it found are linked under the answer. A
  search costs about $0.01, and one answer can make at most 5, or 10 or 20
  if you choose so under Settings, Advanced.
- **Saved prompts.** Type `/` at the start of the box. Some are built in, you can write
  your own, and every note in a folder you choose can be one. Blanks such as `{{today}}`
  and `{{note}}` are filled in, and Tab goes through the others.
- **Shape the answer.** Ask for it short, detailed, or as a table, timeline or
  checklist. Change an earlier question, and its new answer replaces what came after it.
- **Thorough.** Reads every note you choose instead of the best few, then writes a
  report, in the chat you are in. The answer starts as a plan: which notes look
  relevant and what reading them costs. Nothing is sent before you start it. Quotes are
  checked against the notes, and the report says what couldn't be read. You can ask on
  about it, or read it over the whole window.
- **Search by words**, always on and always local. **Search by meaning**, off until
  you agree to it, also finds notes that say the same thing in other words.
- **Best matches first**, also off until you agree to it. A second model reads the
  40 best matches of each search the assistant makes, and puts the most useful ones
  first. It works with or without search by meaning.
- **Quotes are checked.** When an answer is finished, your browser compares its quotes
  with the notes the chat has read. If one isn't there, a warning under the answer
  shows it. The answer itself is not changed. Only clear cases are reported, so no
  warning doesn't prove that every quote is right.
- **Text that was already sent can cost less.** Each step of an answer sends the chat
  so far again. askvault keeps its start the same, because many providers charge less
  for text they still hold. Claude and Qwen models have to be asked, and then hold it for
  five minutes. Under Settings, Advanced you can make that an hour, or switch it off.
  The line under an answer shows its cost and, with a paid
  model, how much was reused.
- **A model that fails is asked again**, up to three times in all, before anything is shown.
  If it still fails, you get a plain sentence instead of an error page. A model that writes
  its searches as text instead of making them still gets them carried out.
- **Models stay current.** The list comes live from OpenRouter. "Best free" follows
  the most used free model that is working, and tells you when it changes.
- **Set up new chats once.** Settings, New chats has what every new chat starts with: web
  search, memory, Ask or Thorough, the layout of answers, the model and its effort. Each can
  still be changed in a single chat.
- **A model per chat.** Settings, Models has the model for all chats. The switcher at the
  top changes only the chat in front of you.
- **How long a model thinks.** For models with levels, Settings, Models has the effort for
  all chats, and the button next to the model changes it for one. A model without the
  chosen level gets its closest one. Settings, Advanced can also limit how long an answer
  may get. An answer that was cut off says so.
- **Your own database.** Chats, reports, prompts, settings and what search by meaning needs
  are saved in your Postgres or MySQL database. You can move to another one, and export
  or import chats and reports as a file.
- **A memory you can look at.** askvault learns from your chats what
  matters to you, and keeps it as a graph of themes with what belongs to them. You can
  correct and forget anything in it, keep it out of a single chat, and choose the model that
  does the learning. It learns while an answer is written, from what you say, the answer and
  the notes that were opened for it. The rest of your vault isn't read for that.
- **One key to all of it.** askvault only opens with your passphrase, or with a fingerprint
  where the browser can do it. It can stay open in that browser for minutes, hours or days,
  and one click on the lock at the top shuts it. Your chats, reports and memory are locked
  with it in the browser, so the askvault server can't read what is saved. If you forget it,
  they are lost.
- **Hidden chats.** A folder at the end of the list keeps chats out of sight: they are in no
  list, search or menu until you show again that it's you, and the memory learns nothing from
  them.
- **Your notes in any browser.** If you like, a copy of your notes, cut into chunks, is
  locked in your browser and saved in your database. In a browser that doesn't have the
  folder, the passphrase opens it. A line above the message box always says when the model
  works from that copy, or can't look at notes at all.
- **It suggests and asks back.** When a question needs more than a search can show, the
  assistant suggests going through all the notes about it, with the list and the cost. When a
  question can mean two things, it asks once. Both have a switch.
- **Chats get a proper name** from a small model, unless you type one or turn that off.

## What leaves your browser

Everything goes to the askvault server first. It adds your OpenRouter key, passes requests on
without keeping them, and encrypts what is saved once more. Chats, reports, the memory and
the copy of your notes are locked in your browser before that.

| What | Ends up with | When |
|---|---|---|
| Your question, the chat so far, and the parts of notes the answer needs | The chosen model, through OpenRouter | When you ask |
| What you link or add: the text of notes, chats, reports and files, and pictures | The chosen model, through OpenRouter | When you ask, and again with later questions in that chat |
| What fits your question in your memory | The chosen model, through OpenRouter | When you ask, if you have a memory and it is on in that chat |
| Every note you selected, in full | The chosen model, through OpenRouter | When you press Start reading in Thorough |
| Every note once, then new and changed ones, and each search. If you have a memory, all its entries, again each time you open askvault | The companies named on the consent screen, through OpenRouter | Only if you turn on search by meaning, for that vault |
| Each search the assistant makes, and up to 40 short sections it found, with their names | The companies named on the consent screen, through OpenRouter | Only if you turn on "Put the best matches first", for that vault |
| The words of each web search, which the assistant writes and which can come from your notes | A small model and [Exa](https://exa.ai), a search company, through OpenRouter | Only for questions you ask with Web turned on |
| The first question of a chat and the start of its answer | A small model, through OpenRouter | Once per chat, to name it, unless you turn that off |
| Your question, the answer and the notes that were opened for it | A small model, or the one you choose for learning, through OpenRouter | Only if you have a memory that learns from chats, and never when something in the chat is from a folder you left out since |
| The text of notes you choose for the memory to learn from | A small model, or the one you choose for learning, through OpenRouter | When you press Learn from them |
| A random id for the chat | OpenRouter, so it can stay with the company that already holds the chat | When you ask |
| Chats with the pictures you added, and reports | Your own database, locked with your passphrase in the browser before they are sent | As you go |
| Your memory, and your notes as chunks | The same | If you use the memory or the copy |
| Prompts, settings, the names of your vaults, and the numbers for search by meaning | Your own database, encrypted by the server | As you go |
| Your name, email address, OpenRouter key and database address, and the days you were here | askvault's own database. The key and the address are encrypted | When you sign in and set up |
| Which page was visited, with country, browser and device | Vercel Analytics, without cookies | When you visit |

PDFs are opened in the browser, and only their text is sent, unless they are scans.
Pictures are made smaller first, and are kept in the chat, so exports of the chat hold them too.
By default, requests that carry your notes only go to providers that promise not to train on them.

## Who can read what is saved

- **Whoever runs your database** sees that there are items, of which kind, how large and from when.
- **The askvault server** holds the key to prompts, settings, the names of your vaults and the numbers for
  search by meaning. Those numbers aren't text, but parts of a text can be guessed from them, which is why
  they are encrypted too. What you ask and what is answered also passes through it on the way to the model
  and back. It doesn't keep that.
- **Only you, with your passphrase,** can open your chats, reports, memory and the copy of your notes. The
  passphrase is never sent or saved, and nobody can recover it. A passkey opens the same lock: it gives your
  browser a secret, which never leaves it. The code that does the locking comes from the askvault server
  each time you open the page, so you have to trust that, or run your own.
- **Somebody at your open computer** can't get past the lock screen. Whoever can sign in with your Google
  account can start over with a new passphrase, but that deletes everything the old one had locked.
- **Files you export** aren't locked. Anybody who has one can read it.
- **Saved chats** hold your questions and the answers. The text that was read in notes isn't saved with
  them, only where it was found. Answers can quote your notes.

## What it can't do

- **Change your notes.** Chrome is asked for read access only, and no code can write
  to the vault.
- **See anything outside the folder you pick,** or inside folders you leave out.
- **Recover your passphrase.** You can start over with a new one, which deletes your chats, reports, the
  memory and the copy of the notes. The notes themselves and your settings stay. Where a fingerprint opens
  askvault, you can still choose a new passphrase without losing anything.

## Use it

1. Sign in with Google.
2. Connect a database: Postgres (Neon and Supabase have free ones) or MySQL.
3. Connect OpenRouter, or paste a key.
4. Choose your vault folder, the folders to leave out, and a passphrase.

In Chrome on a computer, askvault remembers the folder. Firefox, Zen and Safari have you choose it each time,
because they don't let a website keep a folder. There, and on a phone, a saved copy of the notes helps.

## Work on it

```bash
npm install
npm run dev            # http://localhost:3000
npm test               # unit and interface tests
npm run test:databases # real Postgres and MySQL servers, started for the test
npm run typecheck
npm run build          # also brings the accounts database up to date
npm run eval           # search quality on a made-up vault
```

The server needs these. Without one of them, the page says which is missing.

| Name | What |
|---|---|
| `ACCOUNTS_DATABASE_URL` | Postgres for the accounts. `ACCOUNTS_DATABASE_URL_UNPOOLED` too, if the first goes through a pooler |
| `MASTER_SECRET` | At least 32 random characters. Everything the server encrypts depends on it, so keep a copy: without it nothing saved can be opened again |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From the Google Cloud console, with `https://your-site/api/auth/callback/google` as the redirect address |
| `APP_URL` | Where the site is. Not needed on Vercel |
| `OWNER_EMAIL` | Optional. Who sees how many people use the site, under Settings, People |
| `SIGN_UPS` | Optional. `closed` lets nobody new in |

To try it without Google, start it with `TRY_LOCALLY=1` and a local Postgres, and sign in with
`scripts/make-session.mjs`.

`npm run eval` measures how often each kind of search finds the right note, and how
high it puts it: the old search, search by words, both kinds together, and those put in
order by a second model. The last two need `OPENROUTER_API_KEY` in `.env.local`, which
git ignores. They cost a little, and send only the made-up notes.

| Where | What |
|---|---|
| `app/` | The interface: chat, Thorough, settings, side panels |
| `lib/engine/` | The search engine, in a web worker: reading, indexing, searching |
| `lib/analysis/` | Thorough: planning, reading, checking quotes, writing the report |
| `lib/thorough.ts` | How a report sits in a chat, and what a model gets of it |
| `lib/attach/` | What goes with a question: links, pictures, PDFs and other files |
| `lib/prompts.ts` | Saved prompts and their blanks |
| `app/api/`, `lib/server/` | The server: accounts, encryption, people's databases, OpenRouter |
| `lib/desk.ts` | What is loaded from the database, and the saving behind it |
| `lib/locked-remote.ts` | Locks chats and reports before they leave the browser, also those from before |
| `lib/keep.ts` | What of a chat is saved, so that no text from notes is |
| `lib/lock.ts`, `lib/safe.ts`, `lib/passkey.ts` | The passphrase, the passkeys that stand in for it, and what is locked with it |
| `lib/hidden.ts` | Which chats and reports are out of sight |
| `lib/memory/` | The memory graph: learning, recalling, correcting |
| `lib/agent.ts` | What the model is told, and the tools it can use |
| `lib/web-search.ts` | Web search: what is sent for one, and what comes back |
| `lib/steady.ts` | Asking a failed model again, and reading tool calls it wrote as text |
| `lib/catalog.ts` | The live model list and the best free pick |
| `docs/superpowers/` | The design and the build plan |

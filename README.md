# askvault

Ask your Obsidian vault questions in plain language, and see exactly which notes
the answer came from. askvault is a website for Chrome. It uses your own
[OpenRouter](https://openrouter.ai) key and a model of your choice.

**There is no server.** The site is a set of static files. Your vault is read,
indexed and searched inside your browser.

## What it does

- **Ask.** Finds the right sections of your notes, answers, and opens each source
  at the lines it used. Limit a question to folders, tags or dates.
- **Thorough.** Reads every note you choose instead of the best few, then writes a
  report. You see the list of notes and the price before anything is sent. Quotes
  are checked against the notes, and the report says what couldn't be read.
- **Search by words**, always on and always local. **Search by meaning**, off until
  you agree to it, also finds notes that say the same thing in other words.
- **Models stay current.** The list comes live from OpenRouter. "Best free" follows
  the most used free model that is working, and tells you when it changes.
- **Copies you own.** Chats and reports live in your browser. You can also save them
  to a folder, or to your own Turso database.

## What leaves your browser

| What | Goes to | When |
|---|---|---|
| Your question, the chat so far, and the parts of notes the answer needs | The chosen model, through OpenRouter | When you ask |
| Every note you selected, in full | The chosen model, through OpenRouter | When you start a thorough analysis |
| Every note once, then new and changed ones, and each search | The companies named on the consent screen, through OpenRouter | Only if you turn on search by meaning, for that vault |
| Chats, reports and assistant preferences, encrypted first | Your own Turso database | Only if you connect one |
| Your OpenRouter key | OpenRouter | With each of the requests to it |

Nothing is sent to the people who made askvault. By default, requests that carry
your notes only go to providers that promise not to train on them.

## What it can't do

- **Change your notes.** Chrome is asked for read access only, and no code can write
  to the vault. If you choose a folder for copies, askvault writes only there, and it
  refuses the vault, any folder inside it, and any folder that contains it.
- **See anything outside the folder you pick,** or inside folders you leave out.
- **Recover your passphrase.** It encrypts your key and database token in this
  browser, and is never stored.

Two things are not encrypted: the search index in Chrome's storage, which holds the
text of your notes, and copies saved to a folder. Anyone who can use your computer
account can read them, as they can your vault.

## Use it

You need Chrome on a computer. Safari and Firefox don't let websites read a folder.

1. Enter your OpenRouter key and choose a passphrase.
2. Choose your vault folder and allow read access.
3. Ask something. Next time, only the passphrase is needed.

One tab at a time holds a vault's index. A second tab offers to take over.

## Work on it

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # unit and interface tests
npm run typecheck
npm run build      # a static site
npm run eval       # search quality on a made-up vault
```

`npm run eval` compares the old search, search by words, and both kinds together.
The last one needs `OPENROUTER_API_KEY` in `.env.local`, which git ignores.

| Where | What |
|---|---|
| `app/` | The interface: chat, thorough mode, settings, side panels |
| `lib/engine/` | The search engine, in a web worker: reading, indexing, searching |
| `lib/analysis/` | Thorough mode: planning, reading, checking quotes, writing the report |
| `lib/storage/` | Copies in a folder or database. The only code that writes files |
| `lib/agent.ts` | What the model is told, and the five tools it can use |
| `lib/catalog.ts` | The live model list and the best free pick |
| `docs/superpowers/` | The design and the build plan |

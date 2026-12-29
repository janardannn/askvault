# askvault

Ask your Obsidian vault questions in plain language, and see exactly which notes
the answer came from. askvault is a website for Chrome. It uses your own
[OpenRouter](https://openrouter.ai) key and a model of your choice.

**There is no server.** The site is a set of static files. Your vault is read,
indexed and searched inside your browser.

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
  sending, looking things up and writing the answer cost.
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
- **A model per chat.** Settings, Models has the model for all chats. The switcher at the
  top changes only the chat in front of you.
- **How long a model thinks.** For models with levels, Settings, Models has the effort for
  all chats, and the button next to the model changes it for one. A model without the
  chosen level gets its closest one. Settings, Advanced can also limit how long an answer
  may get. An answer that was cut off says so.
- **Copies you own.** Chats, reports and your own prompts live in your browser. You can
  also save them to a folder, or to your own Turso database.

## What leaves your browser

| What | Goes to | When |
|---|---|---|
| Your question, the chat so far, and the parts of notes the answer needs | The chosen model, through OpenRouter | When you ask |
| What you link or add: the text of notes, chats, reports and files, and pictures | The chosen model, through OpenRouter | When you ask, and again with later questions in that chat |
| Every note you selected, in full | The chosen model, through OpenRouter | When you press Start reading in Thorough |
| Every note once, then new and changed ones, and each search | The companies named on the consent screen, through OpenRouter | Only if you turn on search by meaning, for that vault |
| Each search the assistant makes, and up to 40 short sections it found, with their names | The companies named on the consent screen, through OpenRouter | Only if you turn on "Put the best matches first", for that vault |
| The words of each web search, which the assistant writes and which can come from your notes | A small model and [Exa](https://exa.ai), a search company, through OpenRouter | Only for questions you ask with Web turned on |
| A random id for the chat | OpenRouter, so it can stay with the company that already holds the chat | When you ask |
| Chats with the pictures in them, reports, your own prompts and assistant preferences, encrypted first | Your own Turso database | Only if you connect one |
| Your OpenRouter key | OpenRouter | With each of the requests to it |

PDFs are opened in the browser, and only their text is sent, unless they are scans.
Pictures are made smaller first, and are kept in the chat, so copies and exports of the
chat hold them too.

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
| `lib/storage/` | Copies in a folder or database. The only code that writes files |
| `lib/agent.ts` | What the model is told, and the tools it can use |
| `lib/web-search.ts` | Web search: what is sent for one, and what comes back |
| `lib/steady.ts` | Asking a failed model again, and reading tool calls it wrote as text |
| `lib/catalog.ts` | The live model list and the best free pick |
| `docs/superpowers/` | The design and the build plan |

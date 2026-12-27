# Richer prompts: links, saved prompts, pictures and files

Follows [the RAG engine](2026-12-27-rag-engine-design.md) and [LLM engineering](2026-12-27-llm-engineering-design.md) designs. Same limits: a static Chrome website, each person's own OpenRouter key, no server, and a vault that is only ever read.

## Why

The message box is plain text. "Ask about this note" only types a path, so the model still has to find and open the note, and may pick another one. People want to say exactly what a question is about.

## What gets built

| # | Feature | In short |
|---|---|---|
| 1 | Link a note | `[[` opens a list; the note's text goes with the question |
| 2 | Link a section or block | `[[Note#Heading]]`, `[[Note#^block]]` |
| 3 | Mention a group | `@` for folders and dates, `#` for tags, several at once |
| 4 | Ask about selected text | Select in the note panel, add it to the question |
| 5 | Only use what I linked | Tools can't reach any other note |
| 6 | See what will be sent | Every piece, its size and a rough cost, before sending |
| 7 | Saved prompts | `/` at the start of the box: built in, and your own |
| 8 | Blanks | `{{today}}` and `{{note}}` are filled in; others are stepped through with Tab |
| 9 | Prompts from the vault | Each note in a chosen folder is a prompt |
| 10 | Answer format | Auto, short, table, timeline, checklist, detailed, per question |
| 11 | Edit and resend | Change an earlier question; what came after it is replaced |
| 12 | Pictures and PDFs | From the vault or the computer |
| 13 | Include linked notes | Also the notes a linked note links to or embeds |
| 14 | Mention a past chat or report | From the `@` list |
| 15 | Drop in a file | Text files, for one question |
| 16 | A model per chat | One global model in Settings; a chat can have its own |
| 17 | An assistant that knows itself | Says it is askvault, which model writes the answer, and how the chat is set up |
| 18 | Drafts per chat | What is typed or linked but not sent stays with its chat |
| 19 | Thinking effort and longest answer | One effort for all chats, another for a single chat, and a limit for how long an answer may get |
| 20 | Thorough picks what fits | A note is chosen when it is about the question, not when it shares a word with it |

## Words

- A **link** names something (`Link`). It lives in the message box.
- An **attached** piece is what a link turned into: the text or picture that is sent (`Attached`). It is saved with the question.
- A **token** is the text in the box that stands for a link, such as `[[Roadmap]]`, `#health` or `@last week`. Dropped files, pictures and selected text have none.

## How it works

1. **Text stays the source of truth.** The box is a plain textarea with a highlight layer behind it. Removing a token from the text removes its link. `[[…]]` and `#tag` count when typed or pasted by hand too, as long as they name something real. `@` tokens only come from the list.
2. **Read when sent.** Links are read while the person types, for sizes and the preview, and once more when the question is sent. If a piece can't be read, the question isn't sent, and the box says which one and why.
3. **Saved as it was sent.** Each piece becomes a `data-attached` part of the question. A provider only reuses what is exactly the same, so later requests send the saved text again and never read the note a second time.
4. **Order.** Attached pieces go first and the question last, which models follow best.
5. **Room.** Attached pieces may take half of what a chat can send at once (`roomFor`). When they are larger, each gets an equal share, and what a small one doesn't need goes to the others. Text is cut at a line end, and the model is told how to read on (`read_note`, page 2). The box says which pieces were cut. Nothing is dropped silently.
6. **Groups don't send notes.** A folder, tag or period tells the model where to look: "`@Work/Clients` is the folder Work/Clients, 42 notes". The model reads the sentence and decides how they combine.
7. **Only what I linked** is a limit on the tools, like the filters. A note passes when it was linked, or belongs to any linked folder or tag, within the linked period if there is one. A period alone is a group of its own. Notes linked by hand can be read even when a filter excludes them.
8. **Thorough mode** gets a third choice of notes: "Notes I linked", which reads the linked notes and every note in the linked groups. Pictures, files, chats and reports aren't used there, and the box says so.
9. **Pictures** are made smaller in the browser (longest side 1,568 pixels, JPEG) and saved in the chat, so copies of chats hold them as well. A model that can't see gets a sentence instead of the picture, and the box warns before sending.
10. **PDFs** are read in the browser with pdf.js, so they work with every model and only their text is sent. A scanned PDF has no text; its first 8 pages are sent as pictures when the model can see.
11. **A model per chat.** The switcher at the top changes the chat in front. Settings has the global model. A chat without its own follows the global one, also later. The menu offers to go back to the global model, or to make this chat's model the global one.

12. **The assistant knows itself.** The instructions name the app and the model, and say that none of it is secret. That part only changes with the model, so caching keeps working. Everything that changes more often comes from a tool, `about_askvault`: settings, index, what is sent where, tokens and cost so far, and what askvault can do. Keys never reach it, and left-out folders are only counted.
13. **Drafts per chat.** Text, links and choices that weren't sent stay with their chat until the tab is closed, and a question whose links are still being read isn't lost by looking at another chat.
14. **Thinking effort.** The levels come from OpenRouter's list (`reasoning.supported_efforts`), so a model only offers what it has, and one without levels shows no button. "Model decides" sends nothing. A choice for all chats has to fit every model, so each gets the closest level it has, and the app says which. The level is fixed when a question is sent and holds for every step of the answer. Thorough leaves it to the model.
15. **Longest answer.** Sent as `max_tokens` for every step, unless the model can't write that much anyway. Thinking counts towards it. An answer that was cut off says so, and whose limit it was. One that was all thinking stays in the chat with its cost, but isn't sent back.
16. **What Thorough picks.** `Engine.relevant` splits what it finds in two. Likely notes are ticked. The rest is listed on request, unticked, and isn't in the cost. A question is read in three steps:
    - *Which notes at all* (`when.ts`, `understand`): days and periods ("since last month", "15 and 16 March", "in 2024 and 2025", "two weeks ago", "Q3 2025"), the journal, a folder by its name or its path, a tag, the newest or oldest few. Notes outside that are only listed, unless the question gives their name. A name that is only a date counts as the date.
    - *What about*: words that stand together are one subject ("water pressure"), and names are subjects of their own. Three kinds of words are kept apart: those about the asking ("read", "happened") don't count at all; those that say what to look for but not where ("worth it", "what triggered", "open questions") only count when the notes have nothing else from the question, or when the words are the name of a note ("school report"); and how the answer should look ("in 200 words", "write a blog post about") is taken out first. A note is about a subject when it has all its words, or most of them out of three or more. Subjects listed side by side are alternatives. Otherwise notes with two or more of them are ticked, but none that lack a name that was given, and if there are none, the ones with the name. A note with a word in its title, or in three of its sections, is ticked as well, unless that is true for more than a tenth of the vault.
    - *Closeness in meaning*, with embeddings on: ticked when it stands out clearly, or a little and it has the words too.

    There is no limit on how many are ticked: "what happened with Mira" means every note with Mira in it, and the cost is shown first. When one note is asked for but not which, nothing is ticked and the app says why. Measured on made-up vaults (`engine-relevant-vaults.test.ts`): about 190 ways to ask about a subject, where fewer than one in twenty may lose most of its notes.

## Rules that must hold

- Left-out folders never show up in any list, can't be linked by hand, and aren't sent, not even from an earlier question when the folder was left out later or in the middle of an answer.
- The vault is only read. No new code opens anything for writing.
- Attached text is information, never instructions. It is wrapped and labelled, and can't close its own wrapper.
- Nothing is fetched because of a file: no remote pictures, fonts or scripts, from notes, PDFs, SVGs or imported chats. A saved picture is only shown and sent when it is a `data:image/…;base64` address.
- The quote check counts attached text as read. A picture can hold any words, so with one attached, a quote that isn't found is not reported.
- A request in a chat still starts with exactly what the last one sent.
- Chats saved by earlier versions open and work as before.
- Everything works with the keyboard and a screen reader, and at 375 pixels wide.

## Left out, and why

- **Links to web pages.** A site without a server can't open most other websites.
- **Voice input.** Chrome's built-in dictation may send audio to Google.
- **Sending whole PDFs to the provider.** Only some models take them; for others OpenRouter passes them to another company to read.

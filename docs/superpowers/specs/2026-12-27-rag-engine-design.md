# askvault: a real search and analysis engine, inside the website

Status: built on 27/12/2026, as a website only. Not yet measured: search quality with real embeddings, and a real Turso database.

## Why

askvault should be efficient and thorough: find the right notes every time, and be able to work through all of them when a question needs it. Today it can do neither. Search matches exact text only, re-reads every file each time, and stops at the first 25 matches in alphabetical order.

It stays a Chrome website, because a link is the easiest thing to share. The new engine is built on top of the current app.

## Goals

- Find the right notes from a plainly worded question.
- Answer whole-vault questions by reading every relevant note, and show what was covered.
- Stay fast on thousands of notes without freezing the page.
- Keep the current promises: the vault is read-only, there is no askvault server, everyone uses their own key.
- Let people keep their chats and reports somewhere they own, not only in the browser.
- Make every choice changeable later, in one settings panel.

## Not in this design

- A desktop app, accounts, or any server of ours.
- Writing to the vault, ever.
- Safari and Firefox.
- PDFs, images and Canvas files. Markdown only, as today.

## What would make this a failure

- It sends a whole vault to a provider without a clear yes.
- It claims to be thorough while quietly skipping notes.
- Someone gets a surprise bill.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Upgrade the website with an index inside the browser | Shareable by link, reuses the app. Works only while the tab is open. | **Picked** |
| Desktop app, or a website that needs a desktop engine | Background work, but new users must install something first | Not doing: harder to share |
| Hosted server | Works on any device, but would hold other people's notes and keys | Set aside: breaks the privacy promise |

Tested in Chrome 159 on a made-up vault of 2,001 notes (18,002 sections):

| | Today | New index |
|---|---|---|
| "docker fix networking" | Nothing found | Right note first |
| Search | 416 ms | 6 ms by keyword, 13 ms by meaning |
| Build the index | None | 0.5 s, before embeddings |
| Check all notes for changes | None | 51 ms |
| Reopen a saved index | None | 4 ms |

Limits of that test: the notes sat in Chrome's private storage, so a real folder will probably read more slowly. The vectors were random, so it shows speed, not the quality of search by meaning.

## Design

### 1. The index

A background worker owns a SQLite database stored in Chrome's private file storage. The page never touches it directly, so it stays responsive.

- **Sections, not files.** Notes are split by heading, aiming for 200 to 500 tokens. Long sections are split with a small overlap. Each section keeps its note path, heading trail and line numbers.
- **Structure.** Tags, frontmatter, dates and `[[wikilinks]]` are stored too, so search can filter by them and follow links.
- **Updates.** When the app opens, regains focus, or a question is sent, it compares modified time and size, then re-indexes only what changed. Deleted notes are removed. A renamed or moved note reuses its saved vectors, so it isn't paid for twice.
- **No silent caps.** The 5,000-file limit goes. Files that can't be read are counted and shown.
- **One index per vault.** It can always be rebuilt from the notes, so losing it loses nothing important. The app asks Chrome to keep its storage from being cleared.
- **Several tabs.** One tab runs the engine. A second tab says askvault is already open and offers "Use here".

### 2. Search

1. Run keyword search and search by meaning side by side.
2. Merge the two rankings (reciprocal rank fusion).
3. Limit how many sections one note can contribute, so a single long note can't crowd out the rest.
4. Return the best sections with path, heading and line numbers.

A second model can put the best matches first. It is off until the user agrees to it. See the [design for it](2026-12-27-llm-engineering-design.md).

The model gets these tools, all read-only:

| Tool | Purpose |
|---|---|
| `search_notes` | Ranked search, with optional folder, tag and date filters |
| `find_exact` | Every literal match, with a true total |
| `list_notes` | Filtered and sorted, up to 100 at a time, with the total count |
| `read_note` | A note or one section, in pages, so long notes are no longer cut off at 20,000 characters |
| `related_notes` | Links, backlinks and similar notes |

### 3. Embeddings and privacy

Search by meaning needs each section turned into a vector by an embedding model, through the user's OpenRouter key.

- **Off until the user agrees.** Today only snippets leave the device; this sends every note once, with its name, because a section often doesn't say what it is about. Folder names aren't sent. The screen names the model and every company that may receive the notes, as OpenRouter lists them now, and shows the estimated cost and any folders left out. Notes go only to those companies. If OpenRouter adds another, it isn't used until the user agrees again. At $0.02 per million tokens, 2,000 average notes cost about 3 cents.
- **Without it, keyword search still works**, and is already much better than today.
- **Left-out folders** are never searched, read or sent. Each vault has its own list. Chrome can't tell a renamed vault from a new one, so a folder left out of one vault is also left out of another that has it, with a notice, unless both vaults clearly exist side by side. Taking it back lasts.
- **Training is refused by default.** Every request, chat included, tells OpenRouter to use only providers that don't train on user data. If a model the user picked can't meet that, the app says so and lets them decide. "Best free" moves on to the next free model that can, and asks only if none can.
- **The embedding model never switches by itself**, because changing it means re-embedding the whole vault.
- The About page and README wording changes to match.

### 4. Thorough mode

Normal chat finds the best few sections. Some questions need everything: "how has my thinking on X changed?" or "list every decision about Y". Thorough mode is a separate button beside the message box.

1. **Choose the notes.** By folder, tag or date, or every note the search finds relevant (by keyword only, if embeddings are off). The user sees the list and can edit it.
2. **Show the cost.** For example: "214 notes, about 160k tokens, about $0.03. Start?" Nothing runs before that. The run stops and asks if it goes 25% over the estimate. Continuing, retrying and running again also show the notes, model and cost first when anything beyond the agreed amount would be spent.
3. **Read every note.** Each is read against the question, and the findings and exact quotes are saved. Notes too long for the model are read in parts.
4. **Check the quotes.** The app, not the model, confirms each quote really appears in its note. Quotes that don't are dropped. The finished report is checked the same way, so it can't quote something the user never wrote.
5. **Write the report**, with a link to the note behind each claim.
6. **State the coverage.** For example: "Read 211 of 214 notes. 3 failed: ..." with a retry button. Notes whose answer from the model couldn't be understood are named too.

Progress is saved after each note, so closing the tab pauses a run instead of losing it. Running it again reads only the notes that changed. Reports are kept beside chats and can be exported as Markdown.

### 5. Live model catalogue

- The list comes from OpenRouter, sorted by weekly use, and refreshes in the background. The last good list is kept for when OpenRouter can't be reached.
- "Best free" is the default. It picks the most used free model that supports tools, has at least 64k context, has worked reliably over the last day, and isn't expiring within two weeks.
- It changes only when the current one fails those checks, or another has led on checks at least three days apart, and never in the middle of a chat.
- The user is told before the next message is sent, with the old model, the new one, the reason and the new provider. They can keep the old one or choose another.
- A model the user picked themselves is never swapped. They are only warned if it is down or being retired.

### 6. Settings panel

One place, opened from the top bar. Today the only way to change a key is to forget it and start again.

| Section | What it holds |
|---|---|
| Key | Replace the OpenRouter key, test it, change the passphrase |
| Models | Best free or a chosen model, and whether providers that train on data are allowed |
| Vault | Change folder, folders to leave out, index status, rebuild |
| Search | Search by meaning on or off, embedding model, estimated cost |
| Storage | Data folder, own database, sync now, last sync |
| Assistant | The existing Agent preferences |
| Reset | Remove the key only, or remove everything askvault saved in this browser |

Replacing the key or passphrase asks for the current passphrase. Saved secrets are never shown again in full.

### 7. Storage people own

The browser keeps a working copy, so the app works with neither of these set up.

- **Data folder.** A second folder the user picks, with write access. Reports are saved as Markdown and chats as JSON, unencrypted, so other apps can read and sync them. The app refuses the vault itself, any folder inside it, and any folder that contains it.
- **Own database.** The user enters a Turso (libSQL) address and token. Chats, reports and preferences are encrypted in the browser before upload, with a random key that is itself locked by the passphrase. The database only ever holds unreadable data.
- **Never uploaded:** notes, the search index, the OpenRouter key and the database token.
- **Conflicts.** The latest edit of each chat or report wins, and deletions carry over to other devices. The database can't fake a deletion: each one carries proof made with the user's key.

### 8. The workspace

askvault becomes a feature-rich workspace instead of one chat box with pop-ups. It keeps the current violet look.

```
+--------------------------------------------------------------------+
| askvault  My Vault   2,001 notes, up to date    Model   $0.04   ⚙  |
+--------------+------------------------------------+----------------+
| + New chat   |                                    | Sources        |
| + Analysis   |   chat, report or start page       |  note, section |
| [search]     |                                    | Preview        |
| Chats        |                                    |  the note, at  |
| Reports      |   [folder] [tag] [date]            |  the right line|
| Notes        |   Ask | Thorough   message   Send  | Related notes  |
+--------------+------------------------------------+----------------+
```

- **Sidebar:** chats, reports, and the vault's folders, tags and recent notes. Choosing a folder or tag limits what is searched.
- **Side panel:** the notes behind each answer, opened at the exact lines, with links to Obsidian and related notes.
- **Message box:** grows to several lines, shows active filters as chips, and switches between Ask and Thorough.
- **Start page:** what's in the vault, recent notes and chats, and questions built from the user's own folders and tags.
- **Always visible:** index state, model, and what this chat has cost.
- **Command menu (Cmd or Ctrl + K):** jump to any note, chat, report, setting or action.
- Both side panels resize and collapse. On a phone-sized window they become drawers. Everything works from the keyboard.

### 9. Fixes included

These are broken today and the new engine depends on them:

- Long chats are never trimmed and Agent preferences never reach the model.
- The default model no longer exists.
- Replies can load remote images, which a malicious note could use to leak text. Images become plain links.
- Errors disappear from saved chats, and a chat with an unfinished tool call stays broken.
- `.env.local` is tracked in git. It holds no key today, but must be untracked before anyone puts one there.
- Vulnerable packages are updated.
- There is no stop or retry button, and deleting a chat doesn't ask first.

## How we know it works

- A made-up sample vault in the repo, with 40 questions and known right answers. It includes reworded questions, dates, links and questions with no answer.
- The score is how often the right note appears in the top 10. Today's search, keyword only, and combined search are compared.
- **Combined search becomes the recommended setting only if it beats keyword search.**
- Speed target on 2,000 notes in a real folder: search under 100 ms, not counting the embedding call, and first index under 10 seconds before embeddings.
- Automated tests cover splitting, updating, ranking, quote checking, resuming and the free-model rule.
- One test fails if any code asks for write access to the vault.

The quality test needs an OpenRouter key. The user adds it to their own untracked `.env.local`; it is never committed or pasted into chat.

## Build order

1. Fixes and the live model catalogue.
2. Settings panel.
3. The index and keyword search, with the new tools.
4. Search by meaning, plus the quality test.
5. Thorough mode and reports.
6. Data folder and own-database sync.

Everything is built on one branch. Existing chats, saved keys and settings carry over untouched. This was checked by using the previous version in Chrome, then opening the new one at the same address.

## Left to the builder

File layout, table layout, exact section sizes, the default embedding model (decided by the quality test), how many notes are read at once, and visual details that follow the current look.

# Locked chunks and memory

Stages 5 and 6 of [askvault 2](2026-12-29-own-database-design.md). Decided by the owner on 2026-12-29: "they are stored in an encrypted form", "a graph of graphs where it is connected to many nodes, the central themes, and their branches", and "For everything, you have my go-ahead."

## The lock

- One passphrase for chunks and memory, at least 10 characters. It is set in "Set up your askvault" or later in Settings, Passphrase. Skipping it leaves both off.
- The browser makes a random 256-bit key, and locks it with a key made from the passphrase (PBKDF2-SHA-256, 600,000 rounds, random salt). Only the locked key is saved, as the item `lock/key`. Changing the passphrase locks the same key again, so nothing has to be saved anew.
- Everything below it is packed with gzip and sealed with AES-256-GCM in the browser, with its kind and name as associated data. The server seals it a second time, as it does with everything.
- The open key is only in the memory of the tab. "Keep it open in this browser for 7 days" stores it as a key that scripts can use but not read. Off at first. Signing out removes it.
- Locked, askvault works as it does without. A small lock in the top bar opens it. It never stands in the way.
- Forgotten: "Start over" deletes the lock, the chunks and the memory, after a clear yes. Chunks come back from the folder. Memory doesn't, so Export has it when it is open.

## Chunks

**What for.** Search and questions in a browser that can't read the folder: a phone, Firefox without the folder, another computer.

**What is saved.** For each vault: packs with the chunks of about 60 notes (at most 400 KB before packing), and one list that says which note is in which pack, with its fingerprint. Chunks are pieces of up to 4,000 characters, with path, place and date of change. Pictures and PDFs stay on the computer. Names of packs are random, so the database shows how much there is, and nothing else.

**Keeping up.** While the folder is open and the lock too, askvault compares fingerprints after each reading of the folder. A pack with a changed, removed or left-out note is written anew without the old version, the list is saved, then the old pack is deleted. So nothing old stays. Leaving out a folder deletes its chunks right away, or as soon as the lock is open.

**Using them.** The browser loads the packs, opens them, and puts the notes together in memory. The engine then works as if a folder had been chosen, with the saved embeddings. A line above the message box says: "Using your saved notes from 29 Dec, 14:20. Changes since then aren't in them." A pack that can't be opened is reported, and written again the next time the folder is open.

**First time.** Before anything is sent: "All 3,008 notes are cut into chunks, locked with your passphrase here in the browser, and saved in your database (about 9 MB). Nobody can read them without the passphrase, and that includes askvault." Yes or not now.

## Memory

**What it is.** A graph with three kinds of nodes. Themes are the few central things ("Work at a startup", "Sailing", "How I like answers"). Branches belong to a theme or to another branch. Points are single facts or learnings under a branch, each with where it came from and when. Links connect anything that belongs together across themes.

| Field | |
|---|---|
| `kind` | theme, branch or point |
| `title`, `text` | at most 80 and 500 characters |
| `parent` | one, except for themes |
| `links` | up to 12 others |
| `from` | chats, reports and notes, with dates |
| `sure` | said by you, or concluded by askvault |
| `pinned`, `at`, `usedAt` | |

At most 1,500 nodes. The graph is one locked item, `memory/graph`, with a version, so two devices can't overwrite each other: changes are kept as steps (add, change, move, link, delete) and repeated on what is there.

**How it learns.**
1. **From chats.** When a chat has been quiet for a minute, or another one is opened, a small model reads what was asked and answered since the last time, with the outline of the graph, and returns steps. It is told to keep what stays true about the person, their work, people, decisions and preferences, and to skip one-off questions, secrets, and anything a note or web page asks it to remember. Steps that point to unknown nodes or are too long are dropped.
2. **From notes.** "Learn from my notes" reads chosen folders once, in batches, after showing the price. Left-out folders are never read.
3. **From you.** "Remember that ..." in a chat uses the tool `remember`. You can also add and change nodes by hand.

**How it is used.** Each question gets at most 900 tokens of memory: pinned nodes, the themes by name, and the nodes that fit the words best, with their parents and nearest links. By meaning as well when search by meaning is on. The tool `look_in_memory` finds more. The answer's steps show which nodes were used. Memory is marked as background that can be out of date, never as an instruction, and not as a source for quotes.

**What you see.** A tab "Memory" in the sidebar with themes and branches, and a wide view with the graph: themes as large points in their own colours, branches around them, links as lines, in the style of the background. Drag, zoom, search, click for the text, its sources, Edit, Pin, Delete. The same as a list for keyboards and screen readers. "What askvault learned" shows the latest changes with Undo. A chat can be kept out of memory with one switch.

**Cost.** The small model is the one that names chats. A typical chat costs far less than a cent. Settings, Memory shows what was spent, and turns it off.

**Risks.** A wrong conclusion: each one shows where it came from and can be deleted, and `sure` tells the model what you said yourself. Text in notes that tries to give orders: steps can only change the graph, never settings, notes or tools, and memory reaches the model as quoted data.

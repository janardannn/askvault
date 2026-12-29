# The chat, thought through again

Asked for on 2026-12-29: "the whole chatting experience, asking for thorough context and all this, can be a bit better. Think through this." Built without another round of approval, as agreed.

## What gets in the way today

1. You choose Ask or Thorough before you ask. Whether a question needs every note is hard to know in advance.
2. The box has seven controls. Three of them limit which notes are used: Filter, Link and "Only use what I linked".
3. Nothing says in plain words where the model will look.
4. A vague question gets a guess. "Explain my journal entry" brought technical notes.
5. A quick answer that rests on two passages looks as sure as one that rests on twenty.
6. Every chat is named after its first words.

## How it works from now on

**You just ask.** Ask is the normal way, and the assistant can now do two more things:

- **Suggest a closer read.** When the question needs many notes, it answers with what it found and adds a card: why, which notes, how many. "Choose notes and see the cost" opens the plan Thorough already has. Nothing is read or paid before you say so.
- **Ask back.** When a question could mean clearly different things, and searching didn't settle it, it asks one short question with two to four answers to pick, or your own words. Once per question at most, and never when it can find out by itself.

Both can be turned off in Settings, Assistant. Thorough can still be chosen directly.

**The box says where the model looks.** One button reads "All 189 notes", "23 notes" or "Only what you linked", and opens every way to limit it. One "Add" button lists everything that can go along, each with its sign for people who type: note `[[`, folder or date `@`, tag `#`, saved prompt `/`, picture, PDF or file, past chat or report. Web and layout stay beside them. The size and price of the next question stay by the send button.

**The answer says what it rests on.** Its foot reads "Based on 12 passages in 5 notes", and opens them. When that is little, the closer read is offered there too.

**Names.** After the first answer, a small model writes a name of two to six words from the question and the start of the answer. It uses your OpenRouter key, and costs far less than a cent. It only runs once per chat, never replaces a name you typed, and the first words stay when it fails. Chats that may not go to other companies than the one that answers use the chat's own model. It can be turned off.

**Something always happens.** A wave runs through the background when a question goes out, a light runs along the box while an answer is written, and each step shows as it happens.

## Not doing

- A second model that decides between Ask and Thorough before each question. It would cost time and money on every question, and the assistant knows more after its first search.
- Suggested next questions after every answer. They cost money each time and add noise.

## Parts

- `lib/agent.ts`: tools `suggest_thorough({why, folder?, tags?, after?, before?, paths?})` and `ask_back({question, choices})`. Neither does anything by itself. After `ask_back` the answer ends.
- `app/components/chat/{Suggestion,AskBack}.tsx`: the two cards. A picked answer goes out as the next message.
- `app/components/chat/{AddMenu,ScopeButton}.tsx` in place of the Link, Filter and "Only use" controls.
- `lib/title.ts`: names a chat.

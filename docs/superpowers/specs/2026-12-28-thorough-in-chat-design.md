# Thorough inside the chat

## Why

Thorough opens screens of its own today: a review page, then a report page, with "New analysis" as a second way in. It feels like another app. The owner chose the first of two mockups on 2026-12-28: everything happens in the conversation, and a long report can be read wide.

## What the person sees

1. Thorough stays a switch on the message box. The question is asked in the chat that is already open.
2. **The plan is the answer.** A card says how many notes look relevant, about how many tokens and what it costs, and who gets them. Buttons: Start reading, Choose notes, Answer quickly instead. No note is sent before Start reading. A quick answer keeps to the filter on the card. If other questions came after the plan, or notes are linked to it, the question goes back into the message box instead, with the usual warning that its new answer replaces what follows.
3. **Choose notes** opens the list in the side panel, on a phone in the drawer. Same list as before: relevant or all notes, filter, sort, find, weaker matches on request. The switch between relevant and all notes is only there, not on the card. The card follows every tick.
4. **Reading** turns the card into progress: notes read, quotes so far, cost so far, Pause. The person can ask other things meanwhile, or open another chat. When a report is ready or a reading stops while its card is out of sight, a notice above the message box says so and leads there, also in the same chat. Several are shown one after the other, and each stays until its card was in view.
5. **The report** takes the card's place and looks like any answer, with coverage above it and the usual foot: sources, Read wide, copy, export, run again.
6. **Follow-ups** are typed as always. The report goes along as the earlier answer it is.
   **What is being read stays where it is**, also when a report of thousands of pixels takes the place of a card above it, and after Read wide or another chat. What is being waited for comes into view once: a plan with its buttons, its reading, and a report from its start. From there on it is the person who scrolls. Opening the steps of an answer, or scrolling up a little, is enough to read on in peace.
7. The Reports tab stays, as a list of shortcuts. Each one opens its chat at the report.

"New analysis" is gone from the sidebar and the command menu. The word is Thorough everywhere.

## How it works

- **Messages.** A thorough question is a normal question with `thorough: true` in its metadata. The answer is an assistant message with one part, `data-thorough`: `{ report?: id, scope, linked, on: paths, off: paths, limits?: filters }` (`limits` is the filter of the question while its linked notes are looked at). Before Start there is no `report`, and the plan is worked out again whenever the chat is opened.
- **One copy of the report.** The message only points at the report. The card, the text and the numbers are read from the report store, so a rename, a rerun or a sync shows everywhere. Reports know nothing of chats: the chat a report belongs to is found by the messages that point at it.
- **What the model gets.** When a chat is sent, a finished report becomes the text of that answer, a running or unfinished one becomes one sentence that says so. A report that names a note in a left-out folder is replaced by the usual sentence. Too long for the model: the end is cut, with a line that says so. One that is damaged, or not in this browser, is one sentence too.
- **Running** stays with `Analysis`, not with the chat. Closing or leaving the chat changes nothing, and the chat isn't "busy". Deleting the chat, or replacing the question, pauses it, so nobody pays for a report they can't see. Unless another chat shows the same report.
- **One reading per question.** Once a question has a report, no other version of the chat takes it away: not a save, an import, nor a newer copy from another tab or device that still shows the plan. The merged version counts as newer than both, so every device ends up with it. A tab that is looked at again catches up first, and one that has taken over the vault says so as soon as the reading in the other tab has stopped.
- **Older reports, and ones whose chat was deleted,** open as a chat that starts with the question and the report. It is saved as a chat once something is asked in it, with an id of its own, so two devices that go on from the same report keep both conversations.
- **Deleting a chat** keeps its reports, since they cost money. Where a report is missing, its chat says that it was deleted or hasn't been copied to this browser yet, since the two can't be told apart.
- **Editing a thorough question** puts it back in the message box in Thorough. The report that came from the old question stays in Reports.
- **Cost.** The chat's total includes its reports. It is unknown when one of them is missing.
- **Quotes** in a follow-up are compared with the whole report, also when the model got a cut one. A report keeps the times it was first and last written (`written`), which a new name or a pause doesn't change. Nothing is said about quotes when the report is missing or was written again since. One that was first written after the answer is no reason to stay silent, but a quote that is in it isn't called made up, since the clocks of two devices can differ.
- **Export.** A chat exported as text has the report in it. The file with all chats carries the reports too, and files from before still open.

## Rules that must hold

- Nothing of any note is sent before Start reading, and nothing beyond what the card listed.
- The 25% stop, checked quotes, coverage and left-out folders work as today.
- Every step works with the keyboard and at 375 px. Progress is announced at the start, when it stops and when the report is ready, not for every note.
- Chats and reports from the live version open unchanged. A device still on that version shows the question, and nothing breaks when it asks on.

## Left as it is

How notes are picked, read and written up. Thinking effort stays with the model in Thorough.

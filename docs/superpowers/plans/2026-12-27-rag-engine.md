# askvault RAG engine: build plan

**Goal:** Turn askvault into a thorough, efficient vault search and analysis website, with nothing to install.

**Architecture:** A module worker owns a SQLite index in Chrome's private file storage and is the only code that touches the vault. The page talks to it through one typed `Engine` interface. Chats and reports stay in IndexedDB and are mirrored to a folder or database the user owns.

**Stack:** Next.js 15, React 19, AI SDK 6, OpenRouter, `@sqlite.org/sqlite-wasm` (FTS5, SAH pool storage), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-rag-engine-design.md`

**How it ran:** all seven tasks are done. Tasks 1 and 2 came first. Three agents then built the rest in parallel, each owning its own files. Two reviewers looked for problems, three agents fixed what they found, and fresh reviewers checked the fixes.

| Agent | Owns |
|---|---|
| Engine | `lib/engine/`, `lib/agent.ts`, `lib/transport.ts`, `eval/` |
| Workspace | `app/`, `lib/use-*.ts` |
| Analysis and storage | `lib/analysis/`, `lib/storage/`, `lib/db.ts`, `lib/chats.ts` |

## Global constraints

- The vault is opened with `mode: "read"` only. Code that writes files may appear only in `lib/storage/`, and `tests/read-only.test.ts` checks this.
- No askvault server and no API routes.
- Every OpenRouter request sends `provider.data_collection: "deny"` unless the user has allowed otherwise. Embedding requests also send `provider.only`, with the companies the user agreed to.
- Notes, the index, the OpenRouter key and the database token are never uploaded to the user's database.
- Existing chats, the saved key and preferences must keep working.
- Tests and demos use made-up notes only.

## Review focus

1. **Odd notes:** empty, no headings, one huge line, `#` inside code blocks. Each is indexed without being lost or split wrongly.
2. **Search text with symbols or non-Latin script:** `"`, `*`, `AND`, `c++`, `#tag`. Never an error, and falls back to matching plain text.
3. **Folder access lost during an update:** the existing index is kept, never emptied.
4. **Embedding stops halfway** (rate limit, closed tab): search still works and the next run continues from there.
5. **A second tab:** it is told askvault is already open, and nothing gets corrupted.

## Shared interfaces

Fixed before the agents started, in `lib/engine/protocol.ts`, `lib/analysis/types.ts`, `lib/storage/types.ts` and `lib/workspace.ts`. Agents built against these and didn't change them. File names in the tasks below are the plan; the README lists where things ended up.

## Tasks

### 1. Fixes and live models

**Files:** `lib/agent.ts`, `lib/context.ts`, `lib/catalog.ts` (new), `lib/models.ts`, `app/components/{Chat,ModelSwitcher,Markdown,HistoryPanel}.tsx`, `.gitignore`; delete the unused `lib/vault.ts`.

**Produces:** `parseCatalog(raw)`, `loadCatalog()`, `refreshCatalog()`, `chooseBestFree(models, uptime, state, now)`, `repairHistory(messages)`.

**Tests prove:**
- An 81-message chat sent to a 32k model fits its budget, and the preference text reaches the request.
- Batch and special-hosting variants are hidden; tiers follow the existing price rule.
- Best free skips models that are down (under 90% over a day or 80% over 30 minutes), expire within 14 days or have under 64k context.
- A challenger replaces a healthy current model only after leading on checks 3 days apart.
- A failed turn keeps its error after reload; an unfinished tool call no longer blocks the next message.
- An image in a reply renders as a link, never as `<img>`.

### 2. Settings panel

**Files:** `lib/secrets.ts`, `lib/settings.ts`, `app/components/SettingsPanel.tsx` (all new), `app/page.tsx`, `lib/store.ts`.

**Produces:** `Secrets { openrouter: string; database?: { url: string; token: string }; syncKey?: string }`, `unlockSecrets(pass)`, `updateSecrets(pass, patch)`, `changePassphrase(old, next)`, `loadSettings()`, `saveSettings(patch)`.

**Tests prove:** a key saved by today's version still unlocks; a wrong passphrase changes nothing; replacing the key or passphrase works without losing chats; reset removes exactly what it says.

### 3. Index and keyword search

**Files:** `lib/engine/{protocol,chunk,schema,indexer,search,worker,client}.ts` (new), `lib/agent.ts`; `lib/vault-browser.ts` shrinks to reading files.

**Produces:** `parseNote(path, text)`, `syncIndex(...)`, `keywordSearch(...)`, `createEngine(handle)`.

**Tests prove:** "docker fix networking" returns the right note first among 60 decoys; edits, deletions and renames update the index; filters work; review focus items 1, 2, 3 and 5.

### 4. Search by meaning

**Files:** `lib/engine/embed.ts` (new), `lib/engine/search.ts`, a consent screen in settings, `eval/` with a sample vault and 40 questions.

**Produces:** `embedBatch(cfg, texts)`, `fuse(rankings)`, `npm run eval`.

**Tests prove:** results merge correctly; a renamed note reuses its vectors; nothing is sent before consent; review focus item 4. The eval compares today's search, keyword only, and combined.

### 5. Thorough mode and reports

**Files:** `lib/analysis/{plan,run,quotes}.ts`, `lib/reports.ts`, `app/components/{ThoroughPanel,ReportView}.tsx` (all new), `lib/db.ts`.

**Produces:** `planRun(engine, question, scope)`, `runAnalysis(run, deps)`, `verifyQuote(note, quote)`.

**Tests prove:** every chosen note is read or reported as failed; an invented quote is dropped; closing halfway resumes without re-reading; the run stops at 25% over the estimate; a rerun reads only changed notes.

### 6. Storage people own

**Files:** `lib/storage/{sync,folder,turso,seal}.ts` (new), storage section in settings.

**Produces:** `syncRecords(local, mirror)`, `folderMirror(handle)`, `tursoMirror(cfg, key)`, `seal(key, data)`, `open(key, data)`.

**Tests prove:** the latest edit wins; deletions carry over; a folder that is, contains or sits inside the vault is refused; the database receives no readable text, key or token.

### 7. Everything together

Run the real site in Chrome with a made-up vault and a fake OpenRouter: set up, ask, change settings, run a thorough analysis, save to a folder, reload, open a second tab. Then update the README and About page, and run types, tests, build and audit.

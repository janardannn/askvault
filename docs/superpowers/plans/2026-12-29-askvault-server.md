# askvault server implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Google accounts and a database of each person's own, while the notes and the search stay in the browser.

**Architecture:** Next.js routes hold accounts, keys, the way to each person's database and the way to OpenRouter. The browser keeps the engine and the assistant's steps, and talks only to those routes, by the shapes in `lib/api.ts`. A `Desk` in the browser holds what was loaded, and saves every change with a version.

**Tech stack:** Next.js 15.5, React 19, AI SDK 6, Better Auth 1.7, Prisma 7.10 with driver adapters, sqlite-wasm, Vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-29-own-database-design.md`

## Global constraints

- Branch `server`. `main` and the live site don't change. Nobody pushes.
- Commits have no attribution lines.
- Never read, list or search the person’s own documents. Never read `.env*` files. Tests use made-up notes only.
- The text of a note never reaches the database in these four parts: not in items, embeddings, logs or errors. (Stage 5 adds chunks that only the person's passphrase opens. It isn't part of this plan.)
- No key, database address, token or content in logs, errors or answers. Browser gets the last four characters of a key, and the kind and host of a database.
- The person comes from the session cookie only, never from a body, query or header.
- Nothing but `folder-store` (IndexedDB) and `use-layout` (localStorage) may write to browser storage.
- Files start with a short comment on what they are for. Plain English in everything a person reads: short sentences, no middots, no jargon.
- New code has tests in `tests/`, in the style of the ones there. Tests never need the internet or Docker, except `npm run test:databases`.
- Better Auth, Prisma and database packages are imported only below `lib/server/` and `app/api/`.

## Review focus

1. The reply to a save is lost and the browser sends it again: it counts once, with no clash.
2. Settings can't be loaded: no folder opens, and "nothing left out" is never assumed.
3. The database is asleep or away for a minute (free Neon does this): work goes on, "Not saved yet" shows, and it saves by itself.
4. A chat is opened on a computer whose notes have changed: no crash, no false "quote not found", no old text passed off as current.
5. A person signs out or loses the session while an answer is being written: what is on the screen stays, and signing in again saves it.

## Files

| Where | What |
|---|---|
| `lib/api.ts` | Shapes and limits both sides use. Written first, changed by neither side alone |
| `prisma/accounts/` | Schema and migrations of the accounts database (Postgres) |
| `prisma/store/{postgresql,mysql,sqlite,sqlserver}.prisma` | The one table in a person's database, once per kind |
| `lib/server/env.ts` | Reads and checks the server's settings |
| `lib/server/crypto.ts` | Seals and opens |
| `lib/server/auth.ts` | Better Auth |
| `lib/server/accounts.ts` | What the site knows about a person |
| `lib/server/request.ts` | Who asks, from where, reading bodies, problems as answers |
| `lib/server/address.ts` | Reads and checks a database address |
| `lib/server/store.ts`, `lib/server/pool.ts` | A person's database, and open connections |
| `lib/server/openrouter.ts` | Key check, Connect OpenRouter, passing on |
| `app/api/**` | Thin routes |
| `middleware.ts` | Security headers |
| `lib/remote.ts` | The browser's calls to the server |
| `lib/desk.ts` | What was loaded, and saving |
| `lib/keep.ts` | Takes note text out of a chat, and puts it back |
| `lib/folder.ts`, `lib/folder-store.ts`, `lib/vaults.ts` | The folder, the link to it, and which vault it is |
| `lib/engine/shelf.ts`, `lib/engine/none.ts` | Saved embeddings, and an engine without notes |
| `app/components/gate/**`, `app/components/settings/**` | Screens |

---

# Part A: the server

### Task A1: Settings of the server, sealing, and the accounts database

**Files:** `lib/server/env.ts`, `lib/server/crypto.ts`, `lib/server/accounts.ts`, `prisma/accounts/schema.prisma`, `prisma/accounts/migrations/**`, `prisma.config.ts`, `package.json`, `.gitignore`, `.env.example`; tests `server-crypto.test.ts`, `server-env.test.ts`.

**Produces:**
```ts
// env.ts
export interface ServerEnv { accountsUrl: string; googleId: string; googleSecret: string; master: string; appUrl: string; signUps: boolean }
export function readEnv(from?: NodeJS.ProcessEnv): { env: ServerEnv | null; missing: string[] };
// crypto.ts, all AES-256-GCM: 1 byte format, 12 bytes nonce, 16 bytes tag, contents
export function keyFrom(master: string, purpose: "auth" | "wrap" | "cookie"): Buffer;      // HKDF-SHA256
export function newDataKey(): Buffer;                                                       // 32 random bytes
export function seal(key: Buffer, about: string, plain: Uint8Array): Uint8Array;
export function open(key: Buffer, about: string, sealed: Uint8Array): Buffer;               // throws Unreadable
// accounts.ts
export interface Keeper { userId: string; dataKey: Buffer; key: { value: string; connected: boolean; expiresAt: number | null } | null; database: { address: string; kind: DatabaseKind; host: string; certified: boolean } | null }
export interface Accounts {
  keeper(userId: string): Promise<Keeper>;                         // made on first use
  setKey(userId: string, key: Keeper["key"]): Promise<void>;
  setDatabase(userId: string, database: Keeper["database"]): Promise<void>;
  attempt(userId: string, what: "database" | "key"): Promise<boolean>;  // false above 10 an hour
  remove(userId: string): Promise<void>;                           // user, sessions, accounts, keeper, attempts
}
export function prismaAccounts(env: ServerEnv): Accounts;
```
Values: `ACCOUNTS_DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MASTER_SECRET` (at least 32 characters, else it counts as missing), optional `APP_URL` (else `https://$VERCEL_PROJECT_PRODUCTION_URL`, else `http://localhost:3000`) and `SIGN_UPS` ("closed" stops new accounts). `about` for the wrapped values is `${userId}/data-key`, `/api-key`, `/database`.

- [ ] Tests first: seal and open give the same bytes back; another `about`, another key, a changed byte or a cut one throws `Unreadable`; two seals of the same text differ; `keyFrom` gives other keys for other purposes; `readEnv` names each missing value and never holds a value in what it says.
- [ ] Generated clients go to `lib/server/generated/` (ignored by git). Scripts: `generate` (all five), `postinstall: npm run generate`, `migrate: prisma migrate deploy` for the accounts database, `build: npm run generate && node scripts/migrate-if-set.mjs && next build`. The script runs `migrate` only when `ACCOUNTS_DATABASE_URL` is set, and only for production builds or outside Vercel.
- [ ] Commit.

### Task A2: The person's database

**Files:** `prisma/store/*.prisma`, `lib/server/address.ts`, `lib/server/tables.ts`, `lib/server/store.ts`, `lib/server/pool.ts`, `scripts/test-databases.mjs`; tests `server-address.test.ts`, `server-store.test.ts`, `databases/store.test.ts` (own config, run by `npm run test:databases`).

One table, `askvault_store`: `kind` (60), `id` (120), `version` int, `at` big int, `token` (40), `gone` boolean, `body` bytes or null; key `(kind, id)`. The largest body type of each kind of database (`LongBlob`, `VarBinary(Max)`). A row `meta/owner` holds sealed text, to tell whose it is.

**Produces:**
```ts
// address.ts
export interface Address { kind: DatabaseKind; host: string; port: number; name: string; user: string; password: string }
export function readAddress(text: string): Address;                 // throws Refused with a sentence
export async function publicIp(host: string, lookup?): Promise<string>;  // throws Refused for any private, local or reserved address
// store.ts
export interface Row { kind: string; id: string; version: number; at: number; gone: boolean; body: Uint8Array | null }
export interface Store {
  holds(): Promise<"nothing" | "yours" | "other">;
  setUp(opts?: { erase?: boolean }): Promise<void>;
  versions(kinds: string[]): Promise<Omit<Row, "body">[]>;
  read(kind: string, ids: string[]): Promise<Row[]>;                // opened, last saved first
  each(kinds: string[]): AsyncIterable<Row>;                        // in pages of at most 100 rows or 8 MB
  save(row: { kind: string; id: string; base: number; body: Uint8Array | null; token: string }): Promise<{ ok: true; version: number; at: number } | { ok: false; now: Row | null }>;
  add(kind: string, id: string, body: Uint8Array): Promise<void>;   // embeddings: written once, a second time does nothing
  drop(kind: string, ids?: string[]): Promise<void>;                // really deletes
  copyTo(other: Store, onStep: (s: MoveStep) => void): Promise<void>; // sealed again with the same key, counts compared at the end
  close(): Promise<void>;
}
export function openStore(address: Address, opts: { dataKey: Buffer; ip: string | null; certified: boolean }): Store;
export const statementsFor: (kind: DatabaseKind) => string[];
// pool.ts
export function storeOf(keeper: Keeper): Promise<Store>;             // shared while in use, closed after 60 s without use, 3 connections at most
```
Bodies are gzipped, then sealed with `about` = `${kind}/${id}`. Embeddings are sealed without gzip. Databases connect to the checked IP with the host as TLS server name. SQLite is only `libsql://` or `https://` below `.turso.io`, with `authToken` in the address. TLS always; `certified: false` is tried only for hosts below `.supabase.com` and `.supabase.co`.

- [ ] Address tests: Neon, Supabase pooler, PlanetScale, Azure SQL, Turso and MariaDB examples are read right, with special characters in the password; `localhost`, `127.0.0.1`, `10.x`, `172.16.x`, `192.168.x`, `169.254.169.254`, `100.64.x`, `::1`, `fc00::`, `fe80::`, `::ffff:10.0.0.1` and a name that leads to any of them are refused; a name with one public and one private address is refused; a host with only IPv6 gives a sentence that names the pooler; `sslmode=disable`, a Unix socket, `file:` and `mongodb://` are refused with a sentence each; no sentence holds the password.
- [ ] Store tests on a local SQLite file: first save is version 1; a save on an old base gives what is there; the same token again is a success with the same version; two saves at once, exactly one wins; deleting leaves a mark and a save with the right base brings it back; a 5 MB body comes back intact; `holds` tells nothing, yours and other; swapped bodies of two rows can't be opened; the file holds none of the words that were saved; `copyTo` gives equal rows, and a second run changes nothing.
- [ ] The same tests on real Postgres 17 and MySQL 8, and on SQL Server when its image is there. `scripts/test-databases.mjs` starts and removes its own containers or `mysqld`, on ports of its own, and never touches others.
- [ ] `statementsFor` equals what `prisma migrate diff` gives for each schema (a test compares).
- [ ] Commit.

### Task A3: Accounts and requests

**Files:** `lib/server/auth.ts`, `lib/server/request.ts`, `app/api/auth/[...all]/route.ts`, `app/api/me/**`, `app/api/items/**`, `app/api/vectors/route.ts`; tests `server-routes.test.ts`, `server-cross-person.test.ts`.

**Produces:**
```ts
// request.ts
export interface Asking { userId: string; name: string; email: string; keeper: Keeper }
export interface Server { env: ServerEnv; accounts: Accounts; whoIs(request: Request): Promise<{ id: string; name: string; email: string; hd?: string } | null>; storeOf(keeper: Keeper): Promise<Store> }
export function server(): Server;                       // the real one
export function setServer(fake: Server | null): void;   // for tests
export function route(work: (request: Request, asking: Asking, server: Server) => Promise<Response>): (request: Request) => Promise<Response>;
export async function bodyOf(request: Request): Promise<Uint8Array>;  // unpacks, 60 MB at most when unpacked
export class Trouble extends Error { constructor(code: Problem["code"], message: string, status?: number) }
```
`route` refuses a change (anything but GET) whose `Origin` isn't `appUrl` or whose `Sec-Fetch-Site` isn't `same-origin`, answers 401 `signed-out` without a session, turns every unknown error into 500 `failed`, logs only the route's name and the error's class, and sets `Cache-Control: no-store`.

Better Auth: Google only, `prompt: "select_account"`, sessions of 7 days without renewal, tokens from Google dropped before saving, new accounts refused when `SIGN_UPS` is "closed", its own rate limit on. A cookie `askvault.short` set before signing in makes a session of 12 hours whose cookie has no end date. Routes: `/api/me` GET and DELETE `{empty: boolean}`, `/api/me/sessions` DELETE, `/api/me/database` PUT, DELETE, `/api/me/database/check` POST, `/api/me/key` GET, PUT `{key}`, DELETE, items and vectors as in `lib/api.ts`.

- [ ] Route tests with accounts in memory and SQLite files: every shape in `lib/api.ts`; a packed body; one that is too large; an id with a slash or `..`; a kind that isn't in the list; the reply shapes for no database and no key; 11 tries of an address; signed out; a request from another origin.
- [ ] Cross-person test: it lists every file below `app/api` and fails for a route that isn't in its table. For each, person B asks for what person A saved, with A's ids and with A's user id in body, query and header. Nothing of A comes back or changes.
- [ ] Commit.

### Task A4: OpenRouter

**Files:** `lib/server/openrouter.ts`, `app/api/openrouter/[...path]/route.ts`, `app/api/models/route.ts`, `app/api/models/[...id]/route.ts`, `app/api/connect/openrouter/route.ts`, `app/api/connect/openrouter/callback/route.ts`, `vercel.json`, `middleware.ts`; tests `server-openrouter.test.ts`, `server-headers.test.ts`.

- [ ] Passing on: only POST and only `PASSED_ON`; the body goes through as it is (unpacked first); headers sent are `Authorization`, `Content-Type`, `X-Title: askvault` and nothing from the browser; status, `Content-Type`, `Retry-After` and the body come back as a stream; when the browser goes, the request to OpenRouter is stopped; no key gives 401 in OpenRouter's own shape, `{error: {code: 401, message}}`, so `lib/errors.ts` understands it. `maxDuration = 300`, `supportsCancellation` in `vercel.json`.
- [ ] Models: the two public addresses `lib/catalog.ts` uses today, kept for 1 hour and 5 minutes on the server, no sign-in needed; an id is checked with `/^[\w.-]+\/[\w.:-]+$/`.
- [ ] Connect: S256, `limit=10`, an end after 90 days, name "askvault"; verifier and state in a sealed cookie for 10 minutes that only the callback path gets, bound to the person; the callback checks both, exchanges the code, saves the key and goes to `/?connected=1` or `/?problem=connect`. The parameters are in `research/orpkce.md` and `research/or-oauth.md`.
- [ ] Headers on every page: `Content-Security-Policy` with a new nonce each time, `script-src 'self' 'nonce-…' 'strict-dynamic' 'wasm-unsafe-eval'`, `connect-src 'self'`, `img-src 'self' data: blob:`, `style-src 'self' 'unsafe-inline'`, `font-src 'self'`, `worker-src 'self' blob:`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`; `Referrer-Policy: no-referrer`; `X-Content-Type-Options: nosniff`; `Permissions-Policy` without camera, microphone and location; HSTS. In `next dev` also `'unsafe-eval'`.
- [ ] Commit.

---

# Part B: the browser's side

### Task B1: Remote and desk

**Files:** `lib/desk.ts`, `lib/use-stored.ts`, `lib/chats.ts`, `lib/reports.ts`, `lib/settings.ts`, `lib/prompts.ts`, `lib/agent-config.ts`, `lib/use-layout.ts`, `lib/catalog.ts`, `lib/use-library.ts`, `lib/analysis/{index,run,lock}.ts` (`lib/remote.ts` is written); delete `lib/db.ts`, `lib/storage/{database,folder,index,local,pick,places,seal,sync,turso,types}.ts`, `lib/crypto.ts`, `lib/secrets.ts`; tests `desk.test.ts`, `fake-server.ts`, and the ones that used IndexedDB or localStorage.

**Consumes:** `lib/api.ts` only. `tests/fake-server.ts` is a small server in memory with the same answers.

**Produces:**
```ts
// remote.ts is there already: Remote, remote, ServerProblem, call, eachLine, askOpenRouter
// desk.ts
export type Next<T> = (now: T | undefined, gone: { at: number } | undefined) => T | null;
export class Desk {
  constructor(remote: Remote, opts?: { wait?: (ms: number) => Promise<void> });
  open(): Promise<void>;                       // settings and vaults are here when it resolves; chats and reports keep coming
  loaded(kind: ItemKind): Promise<void>;
  get<T>(kind: ItemKind, id: string): Promise<T | null>;
  list<T>(kind: ItemKind): Promise<T[]>;       // waits until all of the kind are here
  savedAt(kind: ItemKind, id: string): number | null;  // by the server's clock
  now(): number;                               // the server's clock
  change<T>(kind: ItemKind, id: string, next: Next<T>, opts?: { sure?: boolean }): Promise<boolean>;
  remove(kind: ItemKind, id: string): Promise<void>;
  refresh(): Promise<void>;                    // asks for versions, reads what is new
  onChange(cb: (kind: ItemKind, id: string) => void): () => void;
  unsaved(): { count: number; problem: string | null; code: Problem["code"] | null }; onUnsaved(cb: () => void): () => void;
  retry(): void;
  close(): Promise<void>;                      // tries to save what is left, for at most 5 s
}
export function setDesk(desk: Desk | null): void;
export function desk(): Desk;                  // throws when none is open
```
`change` takes effect in memory at once and is saved behind it, one save per item at a time, the latest state only. After a clash it runs every `next` that isn't saved yet again on what came back. It resolves once it is in memory; with `sure`, once it is saved, and then it rejects when the server says no. Without a connection it tries again after 1, 2, 5, 10, then every 30 seconds. `signed-out` stops trying until `retry()`.

`stored(key, parse)` keeps its interface and lives in the item `setting/<key>`; before the desk is open `get` gives `empty` and `set` throws. On a clash, both changes are kept field by field, one level into records, and lists of left-out folders are joined. `kept(key, parse)` is the old localStorage one, for `use-layout.ts` alone. The chosen model becomes `stored("model", …)`, and the state of "Best free" `stored("best-free", …)`. The list of models is no longer saved.

A reading saves a sign of life every 30 seconds. One that is "running", isn't locked in this browser, and was saved less than 90 seconds ago by the server's clock is being worked on elsewhere; an older one is paused. `run.ts` saves with `sure`, and stops with a sentence when that fails.

- [ ] Tests (`analysis-elsewhere.test.ts` for the readings): the five in the review focus that belong here (1, 2, 3 and 5), `change` on something that isn't loaded yet, a clash with a deletion, two changes during one save, `list` while items still come, a damaged item is left out of the list, counted and never saved over, `refresh` brings changes and deletions.
- [ ] `lib/storage/records.ts` moves to `lib/records.ts` and loses what only syncing needed. `lib/chats.ts` and `lib/reports.ts` keep their exported functions.
- [ ] Commit.

### Task B2: Chats without the text of notes

**Files:** `lib/keep.ts`, `lib/chats.ts`, `lib/transport.ts`, `lib/use-chat-session.ts`, `lib/attach/{schema,send,types}.ts`, `lib/engine/{core,protocol}.ts`, `app/lib/seen-text.ts`, `lib/backup.ts`; test `keep.test.ts`.

**Produces:**
```ts
export const NOT_KEPT = "[Result removed: askvault doesn't save the text of notes. Read the note again if you need it.]";
/** The messages as they may be saved. Each text of a note becomes NOT_KEPT and `was`, its fingerprint. */
export function withoutNotes(messages: UIMessage[]): { messages: UIMessage[]; pictures: { id: string; url: string }[] };
export interface Sources { engine: Engine; files: VaultFiles; picture: (id: string) => Promise<string | null> }
/** Puts back what still is as it was. The same array when there was nothing to do. */
export async function withNotes(messages: UIMessage[], from: Sources): Promise<UIMessage[]>;
// protocol.ts, on Engine
recall(places: { path: string; startLine?: number; endLine?: number; heading?: string; page?: number; was: string }[]): Promise<(string | null)[]>;
```
Covers: `search_notes`, `find_exact`, `read_note`, and the old `search_vault`; attached notes, text selected in a note (also in `metadata.links`), and PDFs and pictures from the vault. The output of a tool this file doesn't know isn't saved. `list_notes`, `related_notes`, `about_askvault` and `search_web` stay, and so do pieces from outside the vault, whose pictures become `picture` items named `<first 8 of the chat>-<fingerprint>` and go with the chat. `CLEARED` in `seen-text.ts` already treats `NOT_KEPT` as "something is missing", so quotes aren't called wrong.

- [ ] Test "nothing of a note is saved": a chat with every kind of part, each holding a different marked word from a note; the JSON to save has none of them, the answer's own words are there, and `checkChat` accepts it.
- [ ] Tests: put back when the notes are the same; `NOT_KEPT` stays for one that changed, moved, was deleted or left out; without an engine nothing breaks; the model gets the text again after reopening; saving twice gives the same; export holds no note text either.
- [ ] `useChatSession` fills once after mounting, message by message, never the one being written; the transport fills what is still missing before sending.
- [ ] Commit.

### Task B3: The engine in memory, the folder, and saved embeddings

**Files:** `lib/engine/{core,worker,client,serve,protocol,vectors,embed,rerank}.ts`, `lib/engine/{shelf,none}.ts`, `lib/folder.ts`, `lib/folder-store.ts`, `lib/vaults.ts`, `lib/create-workspace.ts`, `lib/workspace.ts`, `lib/use-workspace.ts`, `lib/use-vault.ts`, `lib/web-search.ts`, `lib/agent.ts`, `lib/analysis/ask.ts`, `app/lib/companies.ts`; delete `lib/engine/{host,opfs}.ts`, `lib/store.ts`; tests `shelf.test.ts`, `folder.test.ts`, `vaults.test.ts`.

**Produces:**
```ts
// folder.ts
export type FolderSource = { kind: "handle"; handle: FileSystemDirectoryHandle } | { kind: "files"; name: string; files: { path: string; file: File }[] };
export const canKeepFolder: () => boolean;                       // showDirectoryPicker is there
export function fromInput(files: FileList): FolderSource;         // <input webkitdirectory>, without the top folder's name
export async function fromDrop(items: DataTransferItemList): Promise<FolderSource | null>;
export function asHandle(source: FolderSource): FileSystemDirectoryHandle;  // same behaviour for the engine, read only
// vaults.ts
export interface KnownVault { id: string; name: string; notes: number; sample: string[]; openedAt: number }  // sample: fingerprints of up to 300 paths
export function recognise(name: string, paths: string[], known: KnownVault[]): { same: KnownVault } | { ask: KnownVault[] } | { new: true };
// shelf.ts
export interface Shelf { load(model: string): AsyncIterable<[string, Int8Array][]>; save(model: string, vectors: [string, Int8Array][]): Promise<void>; tidy(model: string, used: ReadonlySet<string>): Promise<void> }
export function remoteShelf(base?: string): Shelf;
// workspace.ts
export interface Workspace { vaultId: string; engine: Engine; analysis: Analysis; files: VaultFiles; /** Null without notes. */ folder: FolderSource | null }
// Engine
setFolder(source: FolderSource): Promise<IndexStatus>;            // the folder was chosen again
```
The index lives in `:memory:`. "blocked", `takeOver` and the tab lock go. Embeddings are loaded before any are paid for; if loading fails, none are made and the status says why. They are saved in packs of 500, at the latest 10 seconds after the first. `recognise`: the same name and at least 60 % of the sample is the same vault; another name with 90 % too; the same name with 5 to 60 %, or fewer than 20 notes, asks; everything else is new. While asking, everything that any vault leaves out is left out. All calls use `OPENROUTER` and `askOpenRouter`, and `apiKey` disappears from every interface.

- [ ] Tests for each sentence above, the existing engine tests unchanged apart from tabs, `asHandle` against `FakeFolder` (same index from both), and `none.ts` (every method answers, none throws but `readNote`).
- [ ] Commit.

---

# Part C: the screens

### Task C1: Getting in

**Files:** `app/page.tsx`, `app/components/gate/{Gate,SignIn,SetUp,ConnectDatabase,ConnectKey,ChooseFolder,HowToAnswer,SameVault,OldData}.tsx`, `app/components/shell/{Shell,NotSaved}.tsx`; tests `ui-gate.test.tsx`, `ui-root.test.tsx`.

Phases: loading, server not set up (names the missing values), sign in, "Set up your askvault", which vault, opening, open. The set-up page is one page with steps that open one after another and show when they are done: database, OpenRouter, notes with folders to leave out, how it should answer (model, effort, answer style, search by meaning). The first two are needed, the others have "Skip for now". Each step saves by itself, and a person who comes back starts at the first one that isn't done. Later visits skip the page. The same forms are used in settings. (The passphrase step comes with stage 5.) Sign in: what the server can see in three short lines, "This isn't my own computer", a link to `/about#privacy`. Database: one field (`<textarea autocomplete="off">`, so Chrome never offers to save it), what will be added, yes. Key: Connect OpenRouter first, paste second. Folder: the button for this browser, a drop area, "Continue without notes". While askvault is open without notes, a line above the message box stays: "The model can't read your notes here. Open askvault in Chrome on the computer that has them." In a browser without `showDirectoryPicker`, beside the button: "Your browser may call this an upload. Nothing is uploaded, askvault only reads the folder here." `NotSaved` shows while something isn't saved, with Try again and Download, and `beforeunload` asks then. Signed out while open: a dialog over the open chat, with "Continue with Google" in a new tab, and saving goes on afterwards.

### Task C2: Settings, phone, words

**Files:** `app/components/settings/**`, `app/components/shell/{Sidebar,TopBar,SavedTo}.tsx`, `app/components/AboutContent.tsx`, `app/styles/**`, `README.md`; tests `settings.test.tsx`, `ui-shell.test.tsx`.

Account (name, sign out, everywhere, delete), Key (test, connect, replace, remove), Database (kind and host, change, move, disconnect, export and import), the rest as it is. Below 760 px: sidebar and side panel as sheets, the message box at the bottom, all buttons at least 44 px, no sideways scrolling at 360 px. About and README: where everything is, what the server can see, what is sent when search by meaning is on, how to run your own.

---

# Part D: checks

- [ ] `npm run typecheck`, the whole suite in three shards, `npm run test:databases`, `npm run build`.
- [ ] Chrome with made-up vaults of 40, 3,000 and 10,000 notes against a local server with a stand-in for OpenRouter: sign in (session made by a script), both ways to open a folder, ask, reopen, continue without notes, Thorough, two browsers at once, the database stopped for a minute.
- [ ] Marked words from notes, chats and keys: none in any file of the Chrome profile, in either database, or in the server's output.
- [ ] Firefox with the same folder upload.
- [ ] Security review by someone who didn't write the code.


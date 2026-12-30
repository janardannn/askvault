/** The browser's calls to the askvault server. Nothing else in the browser talks to the network. */

import { LARGEST_BODY, PACKED, PAGE, PAGE_NOW, PERSON, type Item, type ItemClash, type ItemKind, type ItemList, type ItemSave, type ItemVersion, type Me, type Problem } from "./api";

/** The server said no, or couldn't be reached. Its message is written for the person. */
export class ServerProblem extends Error {
  constructor(
    readonly code: Problem["code"] | "offline",
    message: string,
    /** 0 when there was no answer. */
    readonly status = 0,
  ) {
    super(message);
    this.name = "ServerProblem";
  }
}

export interface Remote {
  me(): Promise<Me>;
  /** `onList` comes first and names everything there is. Then the items come, the last saved first. */
  items(kinds: ItemKind[], onList: (list: ItemList) => void, onItem: (item: Item) => void): Promise<void>;
  versions(kinds: ItemKind[]): Promise<ItemList>;
  /** Those that exist, in any order. At most MOST_READ. */
  read(items: { kind: ItemKind; id: string }[]): Promise<Item[]>;
  save(save: ItemSave): Promise<{ saved: ItemVersion } | { clash: ItemClash }>;
}

/** Above this many characters a body is worth packing. */
const WORTH_PACKING = 100_000;
const OFFLINE = "The askvault server can't be reached. Check your connection.";
const TOO_LARGE = "This is too large to send. Take out some pictures or files, or start a new chat.";

/** The body as it is sent, packed when that is worth it. */
async function packed(body: string): Promise<{ body: BodyInit; headers: Record<string, string> }> {
  if (body.length < WORTH_PACKING) return { body, headers: {} };
  const small = await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  if (small.size > LARGEST_BODY) throw new ServerProblem("too-large", TOO_LARGE, 413);
  return { body: small, headers: { [PACKED]: "gzip" } };
}

const problemIn = (said: Partial<Problem> | null, status: number) =>
  new ServerProblem(said?.code ?? "failed", said?.message ?? `The askvault server answered with an error (${status}).`, status);

/** The first one who was signed in here. It stays the same until the page is loaded again. */
let openedFor: string | null = null;
export const forgetPersonForTests = () => void (openedFor = null);
const forWhom = (): Record<string, string> => (openedFor ? { [PERSON]: openedFor } : {});

/** One of askvault's own addresses. Answers only when all went well, or with one of the `also` statuses. */
export async function call(path: string, init: { method?: string; json?: unknown; body?: BodyInit; signal?: AbortSignal } = {}, also: number[] = []): Promise<Response> {
  const { json, body, ...rest } = init;
  const sent = json === undefined ? { body, headers: {} } : await packed(JSON.stringify(json));
  const headers = { ...(json !== undefined && { "content-type": "application/json" }), ...sent.headers, ...forWhom(), [PAGE]: String(PAGE_NOW) };
  const response = await fetch(path, { ...rest, body: sent.body, headers, cache: "no-store", credentials: "same-origin" }).catch((err) => {
    if (init.signal?.aborted) throw err;
    throw new ServerProblem("offline", OFFLINE);
  });
  if (response.ok || also.includes(response.status)) return response;
  throw problemIn(await response.json().catch(() => null), response.status);
}

/** What was sent between the two isn't what the server said: it was cut off, or something in between answered. */
const garbled = () => new ServerProblem("offline", "The answer of the askvault server didn't arrive whole. Check your connection.");

const jsonOf = (response: Response) =>
  response.json().catch(() => {
    throw garbled();
  });

function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw garbled();
  }
}

/** Reads an answer that has one JSON value on each line. */
export async function eachLine(response: Response, use: (value: unknown) => void): Promise<void> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new ServerProblem("offline", OFFLINE);
    });
    const lines = (rest + (value ?? "")).split("\n");
    rest = done ? "" : lines.pop()!;
    for (const line of lines) if (line) use(parsed(line));
    if (done) return;
  }
}

const kindsIn = (kinds: ItemKind[]) => `/api/items?kinds=${kinds.join()}`;

export const remote: Remote = {
  async me() {
    const me: Me = await jsonOf(await call("/api/me"));
    openedFor ??= me.person?.id ?? null;
    return me;
  },

  async items(kinds, onList, onItem) {
    let listed: ItemList | null = null;
    let came = 0;
    await eachLine(await call(kindsIn(kinds)), (value) => {
      if (listed) {
        came++;
        onItem(value as Item);
      } else onList((listed = value as ItemList));
    });
    const expected = (listed as ItemList | null)?.versions.filter((v) => !v.gone).length;
    // an answer that ends early would otherwise look like everything there is
    if (expected === undefined || came < expected) throw new ServerProblem("offline", "Your chats didn't load completely.");
  },

  versions: async (kinds) => jsonOf(await call(`${kindsIn(kinds)}&only=versions`)),

  async read(items) {
    const found: Item[] = [];
    if (items.length) await eachLine(await call("/api/items/read", { method: "POST", json: { items } }), (value) => void found.push(value as Item));
    return found;
  },

  async save(save) {
    const response = await call("/api/items", { method: "PUT", json: save }, [409]);
    const said = await jsonOf(response);
    if (response.status !== 409) return { saved: said };
    // "no-database" may come with the same status
    if ("code" in said) throw problemIn(said, response.status);
    return { clash: said };
  },
};

/** `fetch` for everything that goes on to OpenRouter. The answer comes back as OpenRouter gave it, whatever its status. */
export const askOpenRouter: typeof fetch = async (input, init = {}) => {
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.delete("authorization"); // the server has the key
  for (const [name, value] of Object.entries(forWhom())) headers.set(name, value);
  if (typeof init.body !== "string") return fetch(input, { ...init, headers });
  const sent = await packed(init.body);
  for (const [name, value] of Object.entries(sent.headers)) headers.set(name, value);
  return fetch(input, { ...init, body: sent.body, headers });
};

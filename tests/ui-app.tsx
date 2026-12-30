/** Opens the whole interface on a made-up vault, and helps tests use it the way a person would. */
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { vi } from "vitest";
import { MemoryProvider } from "@/app/components/memory/MemoryProvider";
import { Shell, type ShellProps } from "@/app/components/shell/Shell";
import { AUTO_FREE, refreshCatalog, resetCatalogForTests } from "@/lib/catalog";
import type { Me } from "@/lib/api";
import type { Remote } from "@/lib/remote";
import { AccountContext, type Account } from "@/lib/use-account";
import { startDesk } from "./fake-server";
import { createFakeWorkspace, type FakeOptions } from "./fake-workspace";
import { freeModel, stubBrowser, until } from "./helpers";

let root: Root | null = null;

export async function resetApp() {
  await closeApp();
  stubBrowser();
  Element.prototype.setPointerCapture = () => {};
  localStorage.clear();
  resetCatalogForTests();
  await startDesk();
  vi.spyOn(console, "error").mockImplementation(() => {});
}
export async function closeApp() {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
}

export const MODELS = [
  freeModel("nvidia/super:free", "NVIDIA: Super (free)"),
  freeModel("maker/steady", "Maker: Steady", { pricing: { prompt: "0.0000004", completion: "0.0000012" } }),
];

/** Says who runs a model, the way askvault's server passes it on from OpenRouter. Models not named here have no list. */
export function listCompanies(byModel: Record<string, [name: string, tag: string][]>) {
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string | Request, init?: RequestInit) => {
    const model = /models\/(.+?)(?:\/endpoints)?$/.exec(typeof url === "string" ? url : url.url)?.[1];
    const list = model ? byModel[model] : undefined;
    if (!list) return rest(url, init);
    return Response.json({ data: { endpoints: list.map(([provider_name, tag]) => ({ provider_name, tag, uptime_last_1d: 100, uptime_last_30m: 100 })) } });
  });
}

/** Somebody who is signed in, with everything set up. */
export const ADA: Me = {
  missing: [], open: true, person: { id: "ada", name: "Ada Holm", email: "ada@example.test", work: false }, database: { kind: "postgresql", host: "db.example.test" },
  key: { last4: "7f3a", connected: true, expiresAt: null }, offers: ["postgresql"], owner: false,
};
export const accountOf = (over: Partial<Account> = {}): Account => ({ me: ADA, onMe: () => {}, keyProblem: null, leaveFor: async () => true, startAgain: async (first) => (await first?.(), true), signOut: async (first) => (await first?.(), true), onDeleted: () => {}, onStartedOver: () => {}, ...over });

export async function openApp(opts: FakeOptions & { account?: Partial<Account>; props?: Partial<ShellProps>; prepare?: (fake: ReturnType<typeof createFakeWorkspace>) => void; /** Where the passphrase and the memory are saved. Without it there is neither. */ remote?: Remote } = {}) {
  await refreshCatalog(true);
  const fake = createFakeWorkspace(opts);
  opts.prepare?.(fake);
  const el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  const shell = (
    <Shell
      workspace={fake.workspace}
      vaultLabel="Fjord notes"
      pref={AUTO_FREE}
      onPref={() => {}}
      onAllow={async () => true}
      onOpenNotes={() => {}}
      {...opts.props}
    />
  );
  root.render(
    <AccountContext.Provider value={accountOf(opts.account)}>
      {opts.remote ? <MemoryProvider remote={opts.remote} person="ada">{shell}</MemoryProvider> : shell}
    </AccountContext.Provider>,
  );
  await until(() => $(".app"));
  await until(() => $(".starter"));
  return fake;
}

export const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s);
export const $$ = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];

/** Finds something to press by what it says or by its label. */
export function control(name: string | RegExp, within: ParentNode = document): HTMLElement | undefined {
  const is = (s: string | null | undefined) => !!s && (typeof name === "string" ? s.trim() === name : name.test(s.trim()));
  return [...within.querySelectorAll<HTMLElement>("button, a, [role=option], label, summary, input")].find(
    (b) => !b.closest("[hidden], [inert]") && !(b as HTMLButtonElement).disabled && (is(b.getAttribute("aria-label")) || is(b.textContent)),
  );
}
export async function press(name: string | RegExp, within?: ParentNode) {
  (await until(() => control(name, within))).click();
}
export function type(el: HTMLElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
export const key = (k: string, init: KeyboardEventInit = {}, on: EventTarget = document.activeElement ?? document.body) =>
  void act(() => on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })));

export async function ask(text: string) {
  type(await until(() => $(".view:not([hidden]) .composer textarea")), text);
  await press("Send");
}

/** Like `until`, for things that have to be looked up. */
export async function eventually<T>(check: () => Promise<T | null | undefined | false>, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting: " + check);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** A streamed answer that asks for a tool first. */
export function toolCall(name: string, args: object, end: object = {}): Response {
  const call = { index: 0, id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } };
  const chunks = [
    { id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", tool_calls: [call] } }] },
    { id: "x", model: "m", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], ...end },
  ];
  return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
}

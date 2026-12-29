// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellProps } from "@/app/components/shell/Shell";
import { listChats } from "@/lib/chats";
import { desk } from "@/lib/desk";
import type { EngineConfig } from "@/lib/engine/protocol";
import { DEFAULT_SETTINGS, engineConfig, excludedIn, getSettings, saveSettings, type Settings } from "@/lib/settings";
import type { Account } from "@/lib/use-account";
import { allSaved, comesFromElsewhere, serverInUse } from "./fake-server";
import type { createFakeWorkspace, FakeOptions } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { RERANK_MODELS, rerankModel, searchPrice } from "@/app/lib/rerank-models";
import { ADA, $, $$, closeApp, control, key, listCompanies, MODELS, openApp, press, resetApp, type } from "./ui-app";

beforeEach(resetApp);
afterEach(closeApp);

interface ShowOptions extends FakeOptions {
  props?: Partial<ShellProps>;
  account?: Partial<Account>;
  prepare?: (fake: ReturnType<typeof createFakeWorkspace>) => void;
  companies?: Parameters<typeof listCompanies>[0];
}

async function show(section: string, opts: ShowOptions = {}) {
  const bodies = stubOpenRouter(MODELS, () => sse("ok"));
  if (opts.companies) listCompanies(opts.companies);
  const fake = await openApp(opts);
  await press("Settings");
  await press(section, await until(() => $(".settings-nav")));
  const body = await until(() => ($(".settings-body h3") ? $(".settings-body") : null));
  return { ...fake, bodies, body };
}
const fill = (label: string, value: string) =>
  type($$(".settings-body label").find((l) => l.textContent === label)!.querySelector("input")!, value);

/** Answers for the account's own addresses, everything else as before. */
function stubAccount(answers: Record<string, unknown>) {
  const rest = globalThis.fetch;
  const asked: { what: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string | Request, init: RequestInit = {}) => {
    const what = `${init.method ?? "GET"} ${typeof url === "string" ? url : url.url}`;
    if (!(what in answers)) return rest(url, init);
    asked.push({ what, body: init.body ? JSON.parse(String(init.body)) : null });
    const answer = answers[what];
    return answer instanceof Error ? Response.json({ code: "refused", message: answer.message }, { status: 400 }) : answer === null ? new Response(null, { status: 204 }) : Response.json(answer);
  });
  return asked;
}
const secretBox = () => until(() => $<HTMLTextAreaElement>(".settings-body .secret-box textarea"));

test("another key is saved on the server, and counts from the next question on", async () => {
  const onMe = vi.fn();
  const { engine } = await show("Key", { account: { onMe } });
  expect($(".settings-body")!.textContent).toContain("Key ending in 7f3a");
  const next = { ...ADA, key: { last4: "new2", connected: false, expiresAt: null } };
  const asked = stubAccount({ "PUT /api/me/key": next });
  const syncs = engine.named("sync").length;
  await press("Replace");
  type(await secretBox(), "sk-or-new2");
  await press("Save key");
  await until(() => $(".set-result.ok"));
  expect(asked).toEqual([{ what: "PUT /api/me/key", body: { key: "sk-or-new2" } }]);
  expect(onMe).toHaveBeenCalledWith(next);
  expect(document.body.textContent).not.toContain("sk-or-new2");
  await until(() => engine.named("sync").length > syncs); // what the old one had stopped goes on
});

test("a key OpenRouter rejects never replaces a working one", async () => {
  const onMe = vi.fn();
  await show("Key", { account: { onMe } });
  stubAccount({ "PUT /api/me/key": new Error("OpenRouter doesn't accept this key.") });
  await press("Replace");
  type(await secretBox(), "sk-or-bad");
  await press("Save key");
  expect((await until(() => $(".settings-body [role=alert]"))).textContent).toContain("doesn't accept this key");
  expect(onMe).not.toHaveBeenCalled();
});

test("removing the key asks twice", async () => {
  const onMe = vi.fn();
  await show("Key", { account: { onMe } });
  const asked = stubAccount({ "DELETE /api/me/key": { ...ADA, key: null } });
  await press("Remove key");
  expect(asked).toHaveLength(0);
  await press("Remove it?");
  await until(() => onMe.mock.calls.length);
  expect(onMe).toHaveBeenCalledWith({ ...ADA, key: null });
});

test("deleting the account asks twice, says what goes, and only empties the database with the tick", async () => {
  const onDeleted = vi.fn();
  const { body } = await show("Account", { account: { onDeleted } });
  const asked = stubAccount({ "DELETE /api/me": null });
  expect(body.textContent).toContain("Also delete everything askvault saved in db.example.test");
  body.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
  await until(() => body.textContent!.includes("can never be opened again"));
  await press("Delete my account", body);
  expect(asked).toHaveLength(0);
  await press("Yes, delete my account", body);
  await until(() => onDeleted.mock.calls.length);
  expect(asked).toEqual([{ what: "DELETE /api/me", body: { empty: false } }]);
});

test("signing out everywhere ends the other sessions first", async () => {
  const signOut = vi.fn(async (first?: () => Promise<unknown>) => (await first?.(), true)); // which saves before it does that
  await show("Account", { account: { signOut } });
  const asked = stubAccount({ "DELETE /api/me/sessions": null });
  await press("Sign out everywhere");
  await press("Sign out everywhere?");
  await until(() => signOut.mock.calls.length);
  expect(asked.map((a) => a.what)).toEqual(["DELETE /api/me/sessions"]);
});

test("only whoever runs askvault sees how many people use it", async () => {
  await show("Account");
  expect(control("People", $(".settings-nav")!)).toBeUndefined();
  await closeApp();
  await show("Account", { account: { me: { ...ADA, owner: true } } });
  expect(control("People", $(".settings-nav")!)).toBeTruthy();
});

test("the command menu offers People to whoever runs askvault, and to nobody else", async () => {
  const offered = async (account?: Partial<Account>) => {
    await openApp({ account });
    key("k", { metaKey: true }, window);
    type(await until(() => $<HTMLInputElement>(".command input")), "settings");
    await until(() => $$("[role=option]").every((o) => o.textContent!.startsWith("Settings")));
    const labels = $$("[role=option]").map((o) => o.textContent!);
    await closeApp();
    return labels.filter((l) => l.startsWith("Settings: People")).length;
  };
  expect(await offered()).toBe(0);
  expect(await offered({ me: { ...ADA, owner: true } })).toBe(1);
});

const SMALL = "openai/text-embedding-3-small";
const BGE = "baai/bge-m3";
const COMPANIES: Parameters<typeof listCompanies>[0] = {
  [SMALL]: [["Azure", "azure"], ["OpenAI", "openai"]],
  [BGE]: [["Parasail", "parasail"], ["DeepInfra", "deepinfra/fp32"]],
};
const agreed = (over: Partial<Settings["meaning"]> = {}) => ({ enabled: true, model: BGE, vaultId: "this-vault", providers: ["deepinfra", "parasail"], memory: true as const, ...over });
const configs = (engine: { named: (n: string) => { args: unknown[] }[] }) => engine.named("configure").map((c) => c.args[0] as EngineConfig);

test("search by meaning stays off until a clear yes, given for this vault only", async () => {
  const { engine, body, bodies } = await show("Search", { vaultId: "this-vault", companies: COMPANIES });
  await press("Search by meaning", body);
  const consent = await until(() => $(".consent-facts"));
  await until(() => consent.textContent!.includes("Every note is sent once, with its name, to Azure or OpenAI"));
  expect(consent.textContent).toMatch(/\d+ notes, about [\d,]+ tokens/);
  expect(consent.textContent).toContain("If you have a memory, its entries are sent too, again each time you open askvault.");
  expect(consent.textContent).toMatch(/costs (about \$|under)/);
  expect(getSettings().meaning.enabled).toBe(false);
  expect(configs(engine).at(-1)).toMatchObject({ embedding: null });

  await press(/BGE M3/, body);
  await press("Yes, send my notes to DeepInfra or Parasail"); // who gets them, not who made the model
  expect(getSettings().meaning).toEqual(agreed());
  await until(() => configs(engine).at(-1)!.embedding?.model === BGE);
  expect(configs(engine).at(-1)!.embedding!.providers).toEqual(["deepinfra", "parasail"]);
  await until(() => body.textContent!.includes("DeepInfra or Parasail"));

  await press("Search by meaning", body); // one press turns it off
  expect(getSettings().meaning.enabled).toBe(false);
  await until(() => configs(engine).at(-1)!.embedding === null);
  expect(bodies).toHaveLength(0);
});

test("an older yes, which didn't speak of the memory, can be given again", async () => {
  const { body } = await show("Search", { vaultId: "this-vault", companies: COMPANIES, prepare: () => saveSettings({ meaning: agreed({ memory: undefined }) }) });
  await press("Change model", body);
  await until(() => $(".consent-facts"));
  await press("Yes, send my notes to DeepInfra or Parasail");
  expect(getSettings().meaning).toEqual(agreed());
  await press("Change model", body);
  await until(() => $(".consent-facts"));
  expect($<HTMLButtonElement>(".consent .primary-sm")!.disabled).toBe(true); // that is agreed by now
});

test("nobody can agree to send notes without seeing who gets them", async () => {
  const { body } = await show("Search");
  await press("Search by meaning", body);
  const problem = await until(() => $(".consent .set-result.bad"));
  expect(problem.textContent).toContain("couldn't be loaded");
  expect($<HTMLButtonElement>(".consent .primary-sm")!.disabled).toBe(true);

  listCompanies(COMPANIES);
  await press("Try again", body);
  await press("Yes, send my notes to Azure or OpenAI", body);
  expect(getSettings().meaning.providers).toEqual(["azure", "openai"]);
});

test("each model says what it would still send, not what the last one would", async () => {
  const { body } = await show("Search", {
    vaultId: "this-vault", companies: COMPANIES, prepared: [SMALL],
    prepare: () => saveSettings({ meaning: agreed({ vaultId: "other-vault" }) }),
  });
  await press("Search by meaning", body);
  const facts = await until(() => $(".consent-facts"));
  await until(() => facts.textContent!.includes("Every note is sent once, with its name, to DeepInfra or Parasail"));
  await press(/Text Embedding 3 Small/, body);
  await until(() => $(".consent-facts")?.textContent?.includes("already prepared"));
  expect($(".consent-facts")!.textContent).not.toContain("Every note is sent");
});

test("the price waits until every note has been read once", async () => {
  let finish = () => {};
  const { engine, body } = await show("Search", {
    companies: COMPANIES,
    prepare: ({ workspace }) => {
      const { estimateEmbedding } = workspace.engine;
      let ready = false;
      workspace.engine.estimateEmbedding = async (m) => ({ ...(await estimateEmbedding(m)), ...(ready ? {} : { sections: 0, tokens: 0, ready: false }) });
      finish = () => (ready = true);
    },
  });
  await press("Search by meaning", body);
  await until(() => $(".consent")!.textContent!.includes("Still reading your notes"));
  expect($(".consent")!.textContent).not.toMatch(/already prepared|\$0\.00/);
  expect($<HTMLButtonElement>(".consent .primary-sm")!.disabled).toBe(true);
  finish();
  await engine.engine.sync();
  await until(() => control(/^Yes, send my notes/, body));
});

test("a folder that can't be read is explained where the price would be, with a way out", async () => {
  const onAllow = vi.fn(async () => true);
  const onOpenNotes = vi.fn();
  const { engine, body } = await show("Search", {
    companies: COMPANIES,
    props: { onAllow, onOpenNotes },
    prepare: ({ workspace }) => {
      workspace.engine.estimateEmbedding = async () => ({ sections: 0, tokens: 0, ready: false });
    },
  });
  engine.setStatus({ state: "error", problem: "folder", message: "The vault folder can't be found. It may have been moved." });
  await press("Search by meaning", body);
  const notice = await until(() => $(".consent .notice-bad"));
  expect(notice.textContent).toContain("The vault folder can't be found.");
  expect(body.textContent).not.toContain("Still reading your notes");
  expect($<HTMLButtonElement>(".consent > .set-actions .primary-sm")!.disabled).toBe(true);
  const syncs = engine.named("sync").length;
  await press("Try again", notice);
  await until(() => engine.named("sync").length > syncs);
  expect(onAllow).toHaveBeenCalledOnce();
  engine.setStatus({ state: "error", problem: "folder", message: "The vault folder can't be found. It may have been moved." });
  await press("Choose the folder again", body);
  expect(onOpenNotes).toHaveBeenCalledOnce();
});

test("a yes given for another vault, or before the companies were named, doesn't count", async () => {
  const other = await show("Search", { vaultId: "this-vault", prepare: () => saveSettings({ meaning: agreed({ vaultId: "other-vault" }) }) });
  expect(other.body.textContent).toContain("needs its own yes");
  expect(control("Search by meaning", other.body)!.getAttribute("aria-checked")).toBe("false");
  expect(configs(other.engine).every((c) => c.embedding === null)).toBe(true);
  await closeApp();

  await comesFromElsewhere("setting", "settings", { meaning: { enabled: true, model: SMALL, vaultId: "this-vault" } });
  const old = await show("Search", { vaultId: "this-vault" });
  expect(old.body.textContent).toContain("agree again");
  expect(configs(old.engine).every((c) => c.embedding === null)).toBe(true);
});

// ---- putting the best matches first --------------------------------------------

const LITE = RERANK_MODELS[0].id;
const FAST = RERANK_MODELS.find((m) => m.maker === "Cohere")!.id;
const READERS: typeof COMPANIES = { ...COMPANIES, [LITE]: [["VoyageAI by MongoDB", "voyageai"]], [FAST]: [["Cohere", "cohere"], ["Azure", "azure/eu"]] };
const BEST_FIRST = "Put the best matches first";
const judge = (over: Partial<Settings["rerank"]> = {}) => ({ enabled: true, model: LITE, vaultId: "this-vault", providers: ["voyageai"], ...over });

test("the reading model gets nothing until a clear yes that names the companies and the price", async () => {
  const { engine, body, bodies } = await show("Search", { vaultId: "this-vault", companies: READERS });
  await press(BEST_FIRST, body);
  const facts = await until(() => $(".consent-facts"));
  expect(facts.textContent).toMatch(/For every search the assistant makes/);
  expect(facts.textContent).toMatch(/up to 40 short sections of your notes.*VoyageAI by MongoDB/);
  expect(facts.textContent).toContain("about $0.0004");
  expect(facts.textContent).toContain("A company that may train on your notes is skipped.");
  expect(facts.textContent).toContain("No folders are left out.");
  expect(getSettings().rerank.enabled).toBe(false);
  expect(configs(engine).every((c) => !c.rerank)).toBe(true);

  await press(new RegExp(rerankModel(FAST)!.label), body);
  await until(() => $(".consent-facts")?.textContent?.includes("Azure or Cohere"));
  await press("Yes, send matches to Azure or Cohere", body);
  expect(getSettings().rerank).toEqual(judge({ model: FAST, providers: ["azure", "cohere"] }));
  await until(() => configs(engine).at(-1)!.rerank);
  expect(configs(engine).at(-1)).toMatchObject({ embedding: null, rerank: { model: FAST, providers: ["azure", "cohere"], allowTraining: false } });
  await until(() => !$(".consent"));
  expect(body.textContent).toContain(rerankModel(FAST)!.label);
  expect(body.textContent).toMatch(/only to Azure or Cohere/);

  await press(BEST_FIRST, body); // one press turns it off
  expect(getSettings().rerank.enabled).toBe(false);
  await until(() => !configs(engine).at(-1)!.rerank);
  expect(bodies).toHaveLength(0);
});

test("nobody can agree to the reading model without seeing who gets the matches", async () => {
  const { body } = await show("Search");
  await press(BEST_FIRST, body);
  expect((await until(() => $(".consent .set-result.bad"))).textContent).toContain("couldn't be loaded");
  expect($<HTMLButtonElement>(".consent .primary-sm")!.disabled).toBe(true);
  expect($(".consent-facts")).toBeNull();
  listCompanies(READERS);
  await press("Try again", body);
  await press("Yes, send matches to VoyageAI by MongoDB", body);
  expect(getSettings().rerank.providers).toEqual(["voyageai"]);
});

test("the consent says so when training is allowed and which folders stay out", async () => {
  const { body } = await show("Search", {
    vaultId: "this-vault", companies: READERS, prepare: () => saveSettings({ allowTraining: true, excluded: { "this-vault": ["Health"] } }),
  });
  await press(BEST_FIRST, body);
  const facts = await until(() => $(".consent-facts"));
  expect(facts.textContent).toContain("You allow providers that may train on your notes.");
  expect(facts.textContent).toContain("Left out, and never sent: Health.");
});

test("another model for the best matches is a new yes, and changing nothing keeps the old one", async () => {
  const { body } = await show("Search", { vaultId: "this-vault", companies: READERS, prepare: () => saveSettings({ rerank: judge() }) });
  await press("Change model", body);
  expect($(".consent h4")!.textContent).toBe("Change the model");
  await until(() => $(".consent-facts"));
  expect($<HTMLButtonElement>(".consent .primary-sm")!.disabled).toBe(true); // already agreed to
  await press("Keep the current one", body);
  expect(getSettings().rerank).toEqual(judge());
  await press("Change model", body);
  await press(new RegExp(rerankModel(FAST)!.label), body);
  await press("Send them to Azure or Cohere and switch", body);
  expect(getSettings().rerank).toEqual(judge({ model: FAST, providers: ["azure", "cohere"] }));
});

test("both consents can be open at once without getting mixed up", async () => {
  const { body } = await show("Search", { vaultId: "this-vault", companies: READERS });
  await press("Search by meaning", body);
  await press(BEST_FIRST, body);
  const [meaning, best] = await until(() => ($$(".consent").length === 2 ? $$(".consent") : null));
  const names = [meaning, best].map((c) => document.getElementById(c.getAttribute("aria-labelledby")!)!);
  expect(names.map((n) => n.closest(".consent"))).toEqual([meaning, best]);
  const checked = () => $$(".consent input[type=radio]").filter((i) => (i as HTMLInputElement).checked);
  expect(checked()).toHaveLength(2);
  await press(new RegExp(rerankModel(FAST)!.label), best);
  await until(() => best.textContent!.includes("Azure or Cohere"));
  expect(checked()).toHaveLength(2);
  expect(meaning.textContent).toContain("Azure or OpenAI");
});

test("why the best matches aren't first is shown where it can be put right", async () => {
  const { engine, body } = await show("Search", { vaultId: "this-vault", companies: READERS, prepare: () => saveSettings({ rerank: judge() }) });
  expect($(".set-result.bad")).toBeNull();
  engine.setStatus({ rerankProblem: "OpenRouter credit has run out, so matches are in the usual order." });
  const problem = await until(() => $(".set-result.bad"));
  expect(problem.textContent).toContain("OpenRouter credit has run out, so matches are in the usual order.");
  expect(problem.textContent).toContain("Reload the page to try again");
  await press(BEST_FIRST, body);
  await until(() => !$(".set-result.bad"));
});

test("each yes counts for its own vault and companies, and taking one back leaves the other", async () => {
  const { engine, body } = await show("Search", {
    vaultId: "this-vault", companies: READERS, prepare: () => saveSettings({ meaning: agreed(), rerank: judge() }),
  });
  expect(configs(engine).at(-1)).toMatchObject({ embedding: { model: BGE }, rerank: { model: LITE } });
  await press("Search by meaning", body);
  await until(() => configs(engine).at(-1)!.embedding === null);
  expect(configs(engine).at(-1)!.rerank).toMatchObject({ model: LITE, providers: ["voyageai"] });
  expect(getSettings().rerank).toEqual(judge());
  await closeApp();

  saveSettings({ meaning: agreed() });
  const again = await show("Search", { vaultId: "this-vault", companies: READERS });
  await press(BEST_FIRST, again.body);
  await until(() => !configs(again.engine).at(-1)!.rerank);
  expect(getSettings().meaning).toEqual(agreed());
  expect(configs(again.engine).at(-1)!.embedding).not.toBeNull();
  await closeApp();

  saveSettings({ rerank: judge() });
  const other = await show("Search", { vaultId: "other-vault", companies: READERS });
  expect(other.body.textContent).toMatch(/You agreed to this for another vault\. Fjord notes needs its own yes\./);
  expect(control(BEST_FIRST, other.body)!.getAttribute("aria-checked")).toBe("false");
  expect(configs(other.engine).every((c) => !c.rerank)).toBe(true);
});

test("settings saved before this existed, or damaged since, mean off", async () => {
  const saved = async (rerank?: unknown) => {
    await comesFromElsewhere("setting", "settings", { meaning: agreed(), ...(rerank === undefined ? {} : { rerank }) });
    return engineConfig(getSettings(), "this-vault");
  };
  expect(await saved()).toMatchObject({ embedding: { model: BGE } });
  expect((await saved()).rerank).toBeUndefined();
  expect(getSettings().rerank).toEqual(DEFAULT_SETTINGS.rerank);
  expect(DEFAULT_SETTINGS.rerank).toMatchObject({ enabled: false, vaultId: null, providers: [], model: LITE });
  for (const odd of [null, true, "yes", [], { enabled: true }, judge({ providers: [] }), judge({ enabled: false }), judge({ vaultId: null }), { ...judge(), providers: "voyageai" }])
    expect((await saved(odd)).rerank, JSON.stringify(odd)).toBeUndefined();
  expect((await saved(judge())).rerank).toEqual({ model: LITE, providers: ["voyageai"], allowTraining: false });
});

test("the models on offer charge by the token, cheapest first", () => {
  expect(RERANK_MODELS.length).toBeGreaterThanOrEqual(3);
  expect(RERANK_MODELS.map((m) => m.price)).toEqual(RERANK_MODELS.map((m) => m.price).sort((a, b) => a - b));
  for (const m of RERANK_MODELS) expect(m.price, m.id).toBeGreaterThan(0);
  expect(searchPrice(LITE)).toBe("about $0.0004");
  expect(searchPrice("someone/else")).toBe("an unknown amount");
});

const box = (name: string) => $$(".check-list label").find((l) => l.textContent!.startsWith(name))!.querySelector("input")!;

test("folders are left out by choosing them, and only when saved", async () => {
  const { engine, body } = await show("Notes", { vaultId: "this-vault" });
  box("Health").click();
  await until(() => control("Leave out 1 folder", body));
  expect(excludedIn(getSettings(), "this-vault")).toEqual([]);
  await press("Leave out 1 folder", body);
  expect(getSettings().excluded).toEqual({ "this-vault": ["Health"] });
  await until(() => configs(engine).at(-1)!.excluded[0] === "Health");
  // it can be brought back, although the index no longer has it
  await until(() => box("Health").checked && $(".check-list")!.textContent!.includes("left out"));
});

test("folders left out before each vault had its own list stay out of every vault", async () => {
  await comesFromElsewhere("setting", "settings", { excluded: ["Health"], meaning: agreed({ vaultId: "a" }) });
  const a = await show("Notes", { vaultId: "a", companies: COMPANIES });
  expect(configs(a.engine).every((c) => c.excluded[0] === "Health")).toBe(true);
  await closeApp();

  const b = await show("Notes", { vaultId: "b" });
  expect(configs(b.engine).every((c) => c.excluded[0] === "Health")).toBe(true);
  box("Health").click();
  await press("Leave out nothing", b.body);
  await until(() => configs(b.engine).at(-1)!.excluded.length === 0);
  await closeApp();

  const again = await show("Notes", { vaultId: "a" });
  expect(configs(again.engine).every((c) => c.excluded[0] === "Health")).toBe(true);
  box("Health").click(); // search by meaning is on here, so putting it back sends it
  expect((await until(() => $(".set-block .set-actions"))).textContent).toContain("are sent to DeepInfra or Parasail");
});

/** What another tab saves, and whether this one has heard of it. */
async function otherTab(change: object, { told = true } = {}) {
  await allSaved();
  serverInUse().put("setting", "settings", { ...serverInUse().data("setting", "settings"), ...change });
  if (told) await desk().refresh();
}

test("choices made in another tab are followed here, and saving doesn't undo them", async () => {
  const { engine, body } = await show("Notes", { vaultId: "this-vault", prepare: () => saveSettings({ meaning: agreed() }) });
  expect(configs(engine).at(-1)!.embedding).not.toBeNull();
  await otherTab({ excluded: { "this-vault": ["Health"] }, meaning: agreed({ enabled: false }) });
  await until(() => configs(engine).at(-1)!.embedding === null && configs(engine).at(-1)!.excluded[0] === "Health");
  await until(() => box("Health").checked);
  expect(body.textContent).not.toContain("Leave out 1 folder"); // it is what's saved, not a change to save

  await otherTab({ excluded: { "this-vault": ["Health", "Work"] } }, { told: false });
  saveSettings({ allowTraining: true });
  await allSaved();
  const both = { allowTraining: true, excluded: { "this-vault": ["Health", "Work"] }, meaning: { enabled: false } };
  expect(getSettings()).toMatchObject(both);
  expect(serverInUse().data("setting", "settings")).toMatchObject(both);
});

test("before the notes are looked at again, what was chosen in another tab counts", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  const { engine } = await openApp({ vaultId: "this-vault", prepare: () => saveSettings({ meaning: agreed() }) });
  await until(() => engine.named("sync").length);
  const before = engine.calls.length;
  await otherTab({ excluded: { "this-vault": ["Health"] }, meaning: agreed({ enabled: false }) }, { told: false });
  window.dispatchEvent(new Event("focus"));
  await until(() => engine.calls.slice(before).some((c) => c.name === "sync"));
  const names = engine.calls.map((c) => c.name);
  const last = names.lastIndexOf("configure", names.indexOf("sync", before));
  expect(engine.calls[last].args[0]).toEqual({ excluded: ["Health"], embedding: null });
});

test("a file with damaged chats brings in the good ones and says what it left out", async () => {
  const { body } = await show("Database");
  const good = { id: "good1", title: "Berth prices", model: "m", vaultLabel: "V", createdAt: 1, updatedAt: 1, messages: [{ id: "u", role: "user", parts: [{ type: "text", text: "hi" }] }] };
  const file = new File([JSON.stringify({ chats: [{ ...good, id: "x1", title: { a: 1 } }, { ...good, id: "x2", messages: [null] }, good] })], "chats.json");
  const input = body.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [file] });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => body.textContent!.includes("Imported 1 chat. 2 were damaged and left out."));
  expect((await listChats()).map((c) => c.id)).toEqual(["good1"]);
});

// ---- advanced ---------------------------------------------------------------

const pick = (title: string, option: string) =>
  press(option, $$(".settings-body .set-block").find((b) => b.querySelector("strong")!.textContent === title)!);

test("what a chat may use can be chosen, and put back", async () => {
  const { body } = await show("Advanced");
  expect($$(".settings-body .segmented label.on").map((l) => l.textContent)).toEqual(["Standard", "16", "8", "5", "All it can hold", "No limit"]);
  expect(body!.textContent).toContain("is free, so there is nothing to save.");
  expect(body!.textContent).not.toContain("Back to the usual settings");
  await pick("Reuse text that was already sent", "Longer");
  await pick("Steps per answer", "32");
  await pick("Sections per search", "4");
  await pick("Web searches per answer", "20");
  expect(body!.textContent).toContain("About $0.16 for one answer when it uses all 20");
  await pick("Most text sent at once, in tokens", "16k");
  await pick("Longest answer, in tokens", "4k");
  expect(getSettings().chat).toEqual({ reuse: "long", steps: 32, matches: 4, searches: 20, space: 16_000, length: 4_000 });
  expect(body!.textContent).toContain("that is about 16k tokens");
  await press("Back to the usual settings");
  expect(getSettings().chat).toEqual(DEFAULT_SETTINGS.chat);
});

test("saved choices that aren't on offer fall back to the usual ones", () => {
  saveSettings({ chat: { reuse: "forever", steps: 900, matches: 4, space: null, extra: 1 } as never });
  expect(getSettings().chat).toEqual({ ...DEFAULT_SETTINGS.chat, matches: 4 });
});

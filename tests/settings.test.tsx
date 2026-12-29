// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellProps } from "@/app/components/shell/Shell";
import { listChats, putChat } from "@/lib/chats";
import { encryptSecret } from "@/lib/crypto";
import { changePassphrase, saveSecrets, unlockSecrets, updateSecrets, WrongPassphrase } from "@/lib/secrets";
import type { EngineConfig } from "@/lib/engine/protocol";
import { DEFAULT_SETTINGS, engineConfig, excludedIn, getSettings, saveSettings, type Settings } from "@/lib/settings";
import { clearKey, loadKeyBlob, removeEverything, saveKeyBlob, saveModel } from "@/lib/store";
import type { createFakeWorkspace, FakeOptions } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { RERANK_MODELS, rerankModel, searchPrice } from "@/app/lib/rerank-models";
import { $, $$, closeApp, control, listCompanies, MODELS, openApp, press, resetApp, type } from "./ui-app";

beforeEach(resetApp);
afterEach(closeApp);

const chat = { id: "c1", title: "T", model: "m", vaultLabel: "V", createdAt: 1, updatedAt: 1, messages: [] };

test("a key saved by the previous version still unlocks", async () => {
  saveKeyBlob(await encryptSecret("sk-or-v1-old", "secret pass"));
  expect(await unlockSecrets("secret pass")).toEqual({ openrouter: "sk-or-v1-old" });
});

test("a wrong passphrase changes nothing", async () => {
  await saveSecrets({ openrouter: "old" }, "right pass");
  const before = JSON.stringify(loadKeyBlob());
  await expect(updateSecrets("wrong pass", { openrouter: "new" })).rejects.toThrow(WrongPassphrase);
  await expect(changePassphrase("wrong pass", "next pass")).rejects.toThrow(WrongPassphrase);
  expect(JSON.stringify(loadKeyBlob())).toBe(before);
});

test("the passphrase can change without losing any secret", async () => {
  const secrets = { openrouter: "k", database: { url: "libsql://x", token: "t" }, syncKey: "s" };
  await saveSecrets(secrets, "first pass");
  await changePassphrase("first pass", "second pass");
  expect(await unlockSecrets("second pass")).toEqual(secrets);
  await expect(unlockSecrets("first pass")).rejects.toThrow(WrongPassphrase);
});

test("removing the key keeps chats; removing everything clears both", async () => {
  await saveSecrets({ openrouter: "k" }, "some pass");
  saveModel("a/b");
  localStorage.setItem("another-site-key", "keep");
  await putChat(chat);
  clearKey();
  expect(loadKeyBlob()).toBeNull();
  expect(await listChats()).toHaveLength(1);
  await saveSecrets({ openrouter: "k" }, "some pass");
  await removeEverything();
  expect(Object.keys(localStorage)).toEqual(["another-site-key"]);
  expect(await listChats()).toHaveLength(0);
});

interface ShowOptions extends FakeOptions {
  props?: Partial<ShellProps>;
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

test("a new key is checked, saved and used", async () => {
  await saveSecrets({ openrouter: "sk-or-old1" }, "my pass");
  const onSecrets = vi.fn();
  await show("Key", { props: { onSecrets } });
  vi.stubGlobal("fetch", async () => Response.json({ data: { limit_remaining: 4.2 } }));
  fill("New key", "sk-or-new2");
  fill("Your passphrase", "my pass");
  await press("Save new key");
  await until(() => $(".set-result.ok"));
  expect(onSecrets).toHaveBeenCalledWith({ openrouter: "sk-or-new2" });
  expect((await unlockSecrets("my pass")).openrouter).toBe("sk-or-new2");
});

test("a key OpenRouter rejects never replaces a working one", async () => {
  await saveSecrets({ openrouter: "sk-or-old1" }, "my pass");
  await show("Key");
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
  fill("New key", "bad");
  fill("Your passphrase", "my pass");
  await press("Save new key");
  await until(() => $(".set-result.bad"));
  expect(document.body.textContent).toContain("Your current key is still in use");
  expect((await unlockSecrets("my pass")).openrouter).toBe("sk-or-old1");
});

test("a new passphrase is passed on to the database, and a wrong one isn't", async () => {
  await saveSecrets({ openrouter: "k" }, "first pass");
  const { storage } = await show("Key");
  fill("Current passphrase", "wrong pass");
  fill("New passphrase", "second pass");
  await press("Change passphrase");
  expect((await until(() => $(".set-result.bad"))).textContent).toContain("Nothing was changed");
  expect(storage.named("passphraseChanged")).toHaveLength(0);

  fill("Current passphrase", "first pass");
  await press("Change passphrase");
  await until(() => $(".set-result.ok"));
  expect(storage.named("passphraseChanged").map((c) => c.args)).toEqual([["second pass"]]);
});

const SMALL = "openai/text-embedding-3-small";
const BGE = "baai/bge-m3";
const COMPANIES: Parameters<typeof listCompanies>[0] = {
  [SMALL]: [["Azure", "azure"], ["OpenAI", "openai"]],
  [BGE]: [["Parasail", "parasail"], ["DeepInfra", "deepinfra/fp32"]],
};
const agreed = (over: Partial<Settings["meaning"]> = {}) => ({ enabled: true, model: BGE, vaultId: "this-vault", providers: ["deepinfra", "parasail"], ...over });
const configs = (engine: { named: (n: string) => { args: unknown[] }[] }) => engine.named("configure").map((c) => c.args[0] as EngineConfig);

test("search by meaning stays off until a clear yes, given for this vault only", async () => {
  const { engine, body, bodies } = await show("Search", { vaultId: "this-vault", companies: COMPANIES });
  await press("Search by meaning", body);
  const consent = await until(() => $(".consent-facts"));
  await until(() => consent.textContent!.includes("Every note is sent once, with its name, to Azure or OpenAI"));
  expect(consent.textContent).toMatch(/\d+ notes, about [\d,]+ tokens/);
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
  const onChangeVault = vi.fn(async () => {});
  const { engine, body } = await show("Search", {
    companies: COMPANIES,
    props: { onAllow, onChangeVault },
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
  await press("Choose the folder again", notice);
  expect(onChangeVault).toHaveBeenCalledOnce();
  const syncs = engine.named("sync").length;
  await press("Try again", notice);
  await until(() => engine.named("sync").length > syncs);
  expect(onAllow).toHaveBeenCalledOnce();
});

test("a yes given for another vault, or before the companies were named, doesn't count", async () => {
  const other = await show("Search", { vaultId: "this-vault", prepare: () => saveSettings({ meaning: agreed({ vaultId: "other-vault" }) }) });
  expect(other.body.textContent).toContain("needs its own yes");
  expect(control("Search by meaning", other.body)!.getAttribute("aria-checked")).toBe("false");
  expect(configs(other.engine).every((c) => c.embedding === null)).toBe(true);
  await closeApp();

  const old = await show("Search", {
    vaultId: "this-vault",
    prepare: () => localStorage.setItem("askvault.settings.v1", JSON.stringify({ meaning: { enabled: true, model: SMALL, vaultId: "this-vault" } })),
  });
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
  const { engine, body, bodies } = await show("Search", { vaultId: "this-vault", companies: READERS, prepare: () => localStorage.removeItem("askvault.settings.v1") });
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
  expect(configs(engine).at(-1)).toMatchObject({ embedding: null, rerank: { apiKey: "sk-or-test", model: FAST, providers: ["azure", "cohere"], allowTraining: false } });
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

test("settings saved before this existed, or damaged since, mean off", () => {
  const saved = (rerank?: unknown) => {
    localStorage.setItem("askvault.settings.v1", JSON.stringify({ meaning: agreed(), ...(rerank === undefined ? {} : { rerank }) }));
    return engineConfig(getSettings(), "k", "this-vault");
  };
  expect(saved()).toMatchObject({ embedding: { model: BGE } });
  expect(saved().rerank).toBeUndefined();
  expect(getSettings().rerank).toEqual(DEFAULT_SETTINGS.rerank);
  expect(DEFAULT_SETTINGS.rerank).toMatchObject({ enabled: false, vaultId: null, providers: [], model: LITE });
  for (const odd of [null, true, "yes", [], { enabled: true }, judge({ providers: [] }), judge({ enabled: false }), judge({ vaultId: null }), { ...judge(), providers: "voyageai" }])
    expect(saved(odd).rerank, JSON.stringify(odd)).toBeUndefined();
  expect(saved(judge()).rerank).toEqual({ apiKey: "k", model: LITE, providers: ["voyageai"], allowTraining: false });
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
  const { engine, body } = await show("Vault", { vaultId: "this-vault" });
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
  const before = () => localStorage.setItem("askvault.settings.v1", JSON.stringify({ excluded: ["Health"], meaning: agreed({ vaultId: "a" }) }));
  const a = await show("Vault", { vaultId: "a", companies: COMPANIES, prepare: before });
  expect(configs(a.engine).every((c) => c.excluded[0] === "Health")).toBe(true);
  await closeApp();

  const b = await show("Vault", { vaultId: "b" });
  expect(configs(b.engine).every((c) => c.excluded[0] === "Health")).toBe(true);
  box("Health").click();
  await press("Leave out nothing", b.body);
  await until(() => configs(b.engine).at(-1)!.excluded.length === 0);
  await closeApp();

  const again = await show("Vault", { vaultId: "a" });
  expect(configs(again.engine).every((c) => c.excluded[0] === "Health")).toBe(true);
  box("Health").click(); // search by meaning is on here, so putting it back sends it
  expect((await until(() => $(".set-block .set-actions"))).textContent).toContain("are sent to DeepInfra or Parasail");
});

/** What another tab does: it writes, and Chrome tells this one. */
function otherTab(change: object, { told = true } = {}) {
  const key = "askvault.settings.v1";
  localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), ...change }));
  if (told) window.dispatchEvent(new StorageEvent("storage", { key }));
}

test("choices made in another tab are followed here, and saving doesn't undo them", async () => {
  const { engine, body } = await show("Vault", { vaultId: "this-vault", prepare: () => saveSettings({ meaning: agreed() }) });
  expect(configs(engine).at(-1)!.embedding).not.toBeNull();
  otherTab({ excluded: { "this-vault": ["Health"] }, meaning: agreed({ enabled: false }) });
  await until(() => configs(engine).at(-1)!.embedding === null && configs(engine).at(-1)!.excluded[0] === "Health");
  await until(() => box("Health").checked);
  expect(body.textContent).not.toContain("Leave out 1 folder"); // it is what's saved, not a change to save

  otherTab({ excluded: { "this-vault": ["Health", "Work"] } }, { told: false });
  saveSettings({ allowTraining: true });
  expect(getSettings()).toMatchObject({ allowTraining: true, excluded: { "this-vault": ["Health", "Work"] }, meaning: { enabled: false } });
});

test("taking over from another tab starts with what was chosen there", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  const { engine } = await openApp({ blocked: true, vaultId: "this-vault", prepare: () => saveSettings({ meaning: agreed() }) });
  await until(() => $("[role=alertdialog]"));
  otherTab({ excluded: { "this-vault": ["Health"] }, meaning: agreed({ enabled: false }) }, { told: false });
  await press("Use askvault here");
  await until(() => engine.named("takeOver").length);
  const names = engine.calls.map((c) => c.name);
  const last = names.lastIndexOf("configure", names.indexOf("takeOver"));
  expect(engine.calls[last].args[0]).toEqual({ excluded: ["Health"], embedding: null });
});

test("a file with damaged chats brings in the good ones and says what it left out", async () => {
  const { body } = await show("Storage");
  const good = { id: "good1", title: "Berth prices", model: "m", vaultLabel: "V", createdAt: 1, updatedAt: 1, messages: [{ id: "u", role: "user", parts: [{ type: "text", text: "hi" }] }] };
  const file = new File([JSON.stringify({ chats: [{ ...good, id: "x1", title: { a: 1 } }, { ...good, id: "x2", messages: [null] }, good] })], "chats.json");
  const input = body.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [file] });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => body.textContent!.includes("Imported 1 chat. 2 were damaged and left out."));
  expect((await listChats()).map((c) => c.id)).toEqual(["good1"]);
});

test("a database is only saved after exactly those details have been tested", async () => {
  const onSecrets = vi.fn();
  const { storage } = await show("Storage", { props: { onSecrets } });
  fill("Address", "libsql://notes-me.turso.io");
  fill("Token", "wrong");
  fill("Your passphrase", "my pass");
  expect(control("Connect")).toBeUndefined(); // still disabled
  await press("Test connection");
  expect((await until(() => $(".set-result.bad"))).textContent).toContain("refused");
  fill("Token", "right");
  await press("Test connection");
  await until(() => $(".set-result.ok"));
  await press("Connect");
  await until(() => onSecrets.mock.calls.length);
  expect(storage.named("connectDatabase")[0].args).toEqual([{ url: "libsql://notes-me.turso.io", token: "right" }, "my pass"]);

  await press("Disconnect");
  await until(() => $(".option"));
  await press(/^Delete it/);
  fill("Your passphrase", "my pass");
  await press("Disconnect and delete the online copy");
  await until(() => storage.named("disconnectDatabase").length);
  expect(storage.named("disconnectDatabase")[0].args).toEqual(["my pass", { deleteRemote: true }]);
});

test("a folder that lost permission after a restart can be reconnected", async () => {
  const { storage, body } = await show("Storage");
  storage.setStatus({ folder: { name: "Backups", state: "needs-permission", lastSync: null } });
  await press("Reconnect", body);
  await until(() => storage.named("reopenFolder").length === 1);
  expect(body.textContent).toContain("Files in the folder are not encrypted");
});

test("removing everything asks twice", async () => {
  const onRemoveAll = vi.fn(async () => {});
  const { body } = await show("Reset", { props: { onRemoveAll } });
  await press("Remove everything", body);
  expect(onRemoveAll).not.toHaveBeenCalled();
  await press("Yes, delete it all", body);
  expect(onRemoveAll).toHaveBeenCalledOnce();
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

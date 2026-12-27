// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellProps } from "@/app/components/shell/Shell";
import { listChats, putChat } from "@/lib/chats";
import { encryptSecret } from "@/lib/crypto";
import { changePassphrase, saveSecrets, unlockSecrets, updateSecrets, WrongPassphrase } from "@/lib/secrets";
import { getSettings, saveSettings } from "@/lib/settings";
import { clearKey, loadKeyBlob, removeEverything, saveKeyBlob, saveModel } from "@/lib/store";
import type { FakeOptions } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, MODELS, openApp, press, resetApp, type } from "./ui-app";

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

async function show(section: string, opts: FakeOptions & { props?: Partial<ShellProps>; prepare?: () => void } = {}) {
  const bodies = stubOpenRouter(MODELS, () => sse("ok"));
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

test("search by meaning stays off until a clear yes, given for this vault only", async () => {
  const { engine, body, bodies } = await show("Search", { vaultId: "this-vault" });
  const lastConfig = () => engine.named("configure").at(-1)!.args[0];
  await press("Search by meaning", body);
  const consent = await until(() => $(".consent-facts"));
  expect(consent.textContent).toContain("Every note is sent once to OpenAI");
  expect(consent.textContent).toMatch(/\d+ notes, about [\d,]+ tokens/);
  expect(consent.textContent).toMatch(/costs about (\$|under)/);
  expect(getSettings().meaning.enabled).toBe(false);
  expect(lastConfig()).toMatchObject({ embedding: null });

  await press(/BGE M3/, body);
  await press("Yes, send my notes to BAAI");
  expect(getSettings().meaning).toEqual({ enabled: true, model: "baai/bge-m3", vaultId: "this-vault" });
  await until(() => (lastConfig() as { embedding: { model: string } | null }).embedding?.model === "baai/bge-m3");

  await press("Search by meaning", body); // one press turns it off
  expect(getSettings().meaning.enabled).toBe(false);
  await until(() => (lastConfig() as { embedding: unknown }).embedding === null);
  expect(bodies).toHaveLength(0);
});

test("a yes given for another vault doesn't count here", async () => {
  const { engine, body } = await show("Search", {
    vaultId: "this-vault",
    prepare: () => saveSettings({ meaning: { enabled: true, model: "baai/bge-m3", vaultId: "other-vault" } }),
  });
  expect(body.textContent).toContain("needs its own yes");
  expect(control("Search by meaning", body)!.getAttribute("aria-checked")).toBe("false");
  expect(engine.named("configure").every((c) => (c.args[0] as { embedding: unknown }).embedding === null)).toBe(true);
});

test("folders are left out by choosing them, and only when saved", async () => {
  const { engine, body } = await show("Vault");
  const box = (name: string) => $$(".check-list label").find((l) => l.textContent!.startsWith(name))!.querySelector("input")!;
  box("Health").click();
  await until(() => control("Leave out 1 folder", body));
  expect(getSettings().excluded).toEqual([]);
  await press("Leave out 1 folder", body);
  expect(getSettings().excluded).toEqual(["Health"]);
  await until(() => (engine.named("configure").at(-1)!.args[0] as { excluded: string[] }).excluded[0] === "Health");
  // it can be brought back, although the index no longer has it
  await until(() => box("Health").checked && $(".check-list")!.textContent!.includes("left out"));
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

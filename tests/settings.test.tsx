// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SettingsPanel, type SettingsProps } from "@/app/components/SettingsPanel";
import { deleteChat, listChats, putChat } from "@/lib/chats";
import { encryptSecret } from "@/lib/crypto";
import { changePassphrase, saveSecrets, unlockSecrets, updateSecrets, WrongPassphrase } from "@/lib/secrets";
import { clearKey, loadKeyBlob, removeEverything, saveKeyBlob, saveModel } from "@/lib/store";
import { stubBrowser, until } from "./helpers";

let root: Root | null = null;
beforeEach(() => {
  stubBrowser();
  localStorage.clear();
});
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
});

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

async function show(over: Partial<SettingsProps> = {}) {
  const el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  const props: SettingsProps = {
    section: "key", onSection: () => {}, onClose: () => {}, secrets: { openrouter: "sk-or-old1" }, onSecrets: () => {},
    modelPref: "a/b", onModel: () => {}, vaultLabel: "V", onChangeVault: () => {},
    agentConfig: { presets: [], custom: "" }, onAgentConfig: () => {},
    usage: { used: 0, budget: 1, window: 1, pct: 0 }, onRemoveKey: () => {}, onRemoveAll: async () => {}, ...over,
  };
  root.render(<SettingsPanel {...props} />);
  await until(() => document.querySelector(".settings-body"));
}
function type(label: string, value: string) {
  const input = [...document.querySelectorAll("label")].find((l) => l.textContent === label)!.querySelector("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const press = (text: string) =>
  until(() => [...document.querySelectorAll("button")].find((b) => b.textContent === text && !b.disabled)).then((b) => b.click());

test("a new key is checked, saved and used", async () => {
  await saveSecrets({ openrouter: "sk-or-old1" }, "my pass");
  vi.stubGlobal("fetch", async () => Response.json({ data: { limit_remaining: 4.2 } }));
  const onSecrets = vi.fn();
  await show({ onSecrets });
  type("New key", "sk-or-new2");
  type("Your passphrase", "my pass");
  await press("Save new key");
  await until(() => document.querySelector(".set-result.ok"));
  expect(onSecrets).toHaveBeenCalledWith({ openrouter: "sk-or-new2" });
  expect((await unlockSecrets("my pass")).openrouter).toBe("sk-or-new2");
});

test("a key OpenRouter rejects never replaces a working one", async () => {
  await saveSecrets({ openrouter: "sk-or-old1" }, "my pass");
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
  await show();
  type("New key", "bad");
  type("Your passphrase", "my pass");
  await press("Save new key");
  await until(() => document.querySelector(".set-result.bad"));
  expect(document.body.textContent).toContain("Your current key is still in use");
  expect((await unlockSecrets("my pass")).openrouter).toBe("sk-or-old1");
  for (const c of await listChats()) await deleteChat(c.id);
});

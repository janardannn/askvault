// @vitest-environment jsdom
/** Nothing of the app is there before the passphrase or a passkey, once, and for as long as the person wants not again. */

import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LockScreen } from "@/app/components/gate/LockScreen";
import { MemoryProvider } from "@/app/components/memory/MemoryProvider";
import { dropKept, keepChoice, keepPasskeyHere, lastChoice } from "@/lib/lock-store";
import { makeLock } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import type { Remote } from "@/lib/remote";
import { saveSettings } from "@/lib/settings";
import { useMemory } from "@/lib/use-memory";
import { FakeRemote } from "./fake-remote";
import { startDesk } from "./fake-server";
import { fakePasskeys } from "./fake-passkeys";
import { stubBrowser, until } from "./helpers";
import { $, control, press, type } from "./ui-app";

const DAY = 86_400_000;
let root: Root;
let remote: FakeRemote;
const onSignOut = vi.fn();
const onStartedOver = vi.fn();
let isSure = false;

/** What is behind it, with what the app would use. */
function App() {
  const { memory, safe } = useMemory();
  return (
    <div className="app">
      <p>{memory ? "The memory is open" : "No memory"}</p>
      <button type="button" onClick={() => void safe!.close()}>Lock now</button>
    </div>
  );
}
async function open(from: Remote = remote) {
  if (root) await act(async () => root.unmount());
  document.body.innerHTML = "<div id=root></div>";
  root = createRoot($("#root")!);
  await act(async () =>
    root.render(
      <MemoryProvider remote={from} person="ada">
        <LockScreen isSure={() => isSure} onSignOut={onSignOut} onStartedOver={onStartedOver}>
          <App />
        </LockScreen>
      </MemoryProvider>,
    ),
  );
}
const screen = () => $(".lock-screen");
const isBehind = () => $(".behind-lock")!.hasAttribute("inert");
/** Waits for it first: nothing is drawn while `act` goes on. */
async function click(name: string | RegExp) {
  await until(() => control(name));
  await act(() => press(name));
}
const says = (text: string) => until(() => screen()?.textContent?.includes(text));
async function enter(passphrase: string, minutes?: number) {
  const field = await until(() => $<HTMLTextAreaElement>(".lock-screen textarea"));
  if (minutes !== undefined) {
    const time = $<HTMLSelectElement>(".lock-screen select")!;
    await act(async () => {
      time.value = String(minutes);
      time.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  await act(async () => type(field, passphrase));
  await act(async () => field.form!.requestSubmit());
}

beforeEach(async () => {
  stubBrowser();
  await startDesk();
  remote = new FakeRemote();
  const { saved } = await makeLock("a fine passphrase", 100_000);
  await new LockedItems(remote, "lock").save("key", JSON.stringify(saved));
  saveSettings({ ready: true });
  await dropKept();
  await keepChoice(0);
  await keepPasskeyHere(null);
  onSignOut.mockClear();
  isSure = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "credentials");
});

test("a locked memory asks for the passphrase first, and is on once it is entered", async () => {
  await open();
  await until(() => screen()?.textContent?.includes("Enter your passphrase"));
  expect(isBehind()).toBe(true);
  expect($(".app")).toBeNull(); // nothing of it is even drawn
  await enter("a wrong passphrase");
  await until(() => screen()?.textContent?.includes("That passphrase isn’t right."));
  await enter("a fine passphrase");
  await until(() => !screen() && $(".app")?.textContent!.includes("The memory is open"));
  expect(isBehind()).toBe(false);
  await open(); // nothing was chosen, so it asks again
  await until(() => screen()?.textContent?.includes("Enter your passphrase"));
});

test.each([["15 minutes", 15], ["2 hours", 120], ["30 days", 30 * 24 * 60]])("remembered for %s, it isn't asked for again until then", async (label, minutes) => {
  await open();
  await until(() => screen()?.querySelector("select"));
  expect([...screen()!.querySelectorAll("option")].map((o) => o.textContent)).toContain(`For ${label}`);
  await enter("a fine passphrase", minutes);
  await until(() => !screen());
  const now = Date.now();
  vi.useFakeTimers({ toFake: ["Date"], now: now + minutes * 60_000 - 5_000 });
  await open();
  await until(() => $(".app")?.textContent!.includes("The memory is open"));
  expect(screen()).toBeNull();
  vi.setSystemTime(now + minutes * 60_000 + 5_000);
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(screen()).toBeNull(); // not while it is in use
  await open();
  await until(() => screen()?.textContent?.includes("Enter your passphrase"));
  await until(() => $<HTMLSelectElement>(".lock-screen select")!.value === String(minutes)); // the same is offered again
});

test("a time that was chosen before is dropped by choosing none", async () => {
  await open();
  await enter("a fine passphrase", 7 * 24 * 60);
  await until(() => !screen());
  await press("Lock now");
  await until(() => $<HTMLSelectElement>(".lock-screen select")?.value === String(7 * 24 * 60));
  await enter("a fine passphrase", 0);
  await until(() => !screen());
  expect(await lastChoice()).toBe(0);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + DAY });
  await open();
  await until(() => screen()?.textContent?.includes("Enter your passphrase"));
});

test("a time is remembered as soon as it is picked, also when nothing was opened with it", async () => {
  await open();
  const time = await until(() => $<HTMLSelectElement>(".lock-screen select"));
  await act(async () => {
    time.value = "30";
    time.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await open(); // the page is loaded again
  await until(() => $<HTMLSelectElement>(".lock-screen select")?.value === "30");
  await enter("a fine passphrase"); // and it counts without being picked again
  await until(() => !screen());
  await open();
  await until(() => $(".app")?.textContent!.includes("The memory is open"));
  expect(screen()).toBeNull();
});

test("locking brings the screen back, and what was going on behind it stays", async () => {
  await open();
  await enter("a fine passphrase", 60);
  await until(() => !screen());
  const app = $(".app");
  await click("Lock now");
  await says("Enter your passphrase");
  expect(isBehind()).toBe(true);
  expect($(".app")).toBe(app);
  await open(); // not even the time that was chosen opens it now
  await says("Enter your passphrase");
  await click("Sign out");
  expect(onSignOut).toHaveBeenCalledOnce();
});

test("locking one tab locks the others, but not somebody else's", async () => {
  await open();
  await enter("a fine passphrase");
  await until(() => !screen());
  const other = new BroadcastChannel("askvault-lock"); // what another tab says
  other.postMessage("bo");
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(screen()).toBeNull();
  other.postMessage("ada");
  await says("Enter your passphrase");
  const heard: unknown[] = [];
  other.onmessage = (e) => void heard.push(e.data);
  await enter("a fine passphrase");
  await until(() => !screen());
  await click("Lock now");
  await until(() => heard.length === 1);
  expect(heard).toEqual(["ada"]);
  other.close();
});

test("there is no way around it, whatever the settings of the memory are", async () => {
  saveSettings({ ready: true, memory: { use: false, learn: false, since: 0 } });
  await open();
  await says("Enter your passphrase");
  expect(control(/without/i)).toBeUndefined();
  expect($(".app")).toBeNull();
});

test("without a passphrase one has to be set first", async () => {
  remote = new FakeRemote();
  await open();
  await says("Set your passphrase");
  expect($(".app")).toBeNull();
  const [first, second] = [...screen()!.querySelectorAll("textarea")];
  await act(async () => (type(first, "a fine passphrase"), type(second, "a fine passphrase")));
  await act(async () => first.form!.requestSubmit());
  await until(() => $(".app")?.textContent!.includes("The memory is open"));
});

test("setting up isn't asked, since the passphrase is one of its steps", async () => {
  saveSettings({ ready: false });
  await open();
  await until(() => $(".app"));
  expect(screen()).toBeNull();
});

test("when it can't be looked up, it stays shut, says why, and can be tried again", async () => {
  let isBroken = true;
  const broken = new Proxy(remote, { get: (target, name) => (typeof target[name as keyof FakeRemote] === "function" ? (...args: unknown[]) => (isBroken ? Promise.reject(new Error("No network.")) : (target as any)[name](...args)) : target[name as keyof FakeRemote]) });
  await open(broken);
  await says("askvault can’t be opened right now");
  await says("No network.");
  expect($(".app")).toBeNull();
  expect(control("Start over")).toBeUndefined();
  isBroken = false;
  await click("Try again");
  await says("Enter your passphrase");
});

test("starting over takes a new sign-in, so that nobody else can do it at an open browser", async () => {
  await open();
  await says("Enter your passphrase");
  await click("Forgot your passphrase?");
  await says("sign in with Google again first");
  expect(control("Start over")).toBeUndefined();
  await click("Sign in again");
  expect(onSignOut).toHaveBeenCalledOnce();
  isSure = true;
  await open();
  await says("Enter your passphrase");
  await click("Forgot your passphrase?");
  await click("Start over");
  isSure = false; // the page was left open meanwhile
  await click("Delete it all and start over?");
  await until(() => control("Sign in again"));
  expect(await new LockedItems(remote, "lock").get("key")).not.toBeNull();
  isSure = true;
  await open();
  await click("Forgot your passphrase?");
  await click("Start over");
  await click("Delete it all and start over?");
  await says("Set your passphrase");
  expect(await new LockedItems(remote, "lock").get("key")).toBeNull();
});

test("what can't be read any more can be started over from here", async () => {
  remote = new FakeRemote();
  await new LockedItems(remote, "lock").save("key", "{ half");
  isSure = true;
  await open();
  await says("is damaged");
  await click("Start over");
  await click("Delete it all and start over?");
  await says("Set your passphrase");
});

// ---- fingerprints and the like ----------------------------------------------------------

test("a fingerprint is set up with a tick, and opens it from then on", async () => {
  const device = fakePasskeys();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await open();
  await click(/^Unlock with .* next time/);
  await enter("a fine passphrase");
  await until(() => !screen());
  expect(device.made).toHaveLength(1);
  await click("Lock now");
  await until(() => control(/^Unlock with /));
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(device.asked).toBe(0); // it was just locked, so it isn't asked for at once
  expect($(".lock-screen textarea")).toBeNull();
  await click(/^Unlock with /);
  await until(() => !screen() && $(".app")?.textContent!.includes("The memory is open"));
  await open(); // and right away when the page is opened
  await until(() => $(".app")?.textContent!.includes("The memory is open"));
  expect(device.asked).toBe(2);
});

test("closing the fingerprint question leaves the passphrase", async () => {
  const device = fakePasskeys();
  await open();
  await click(/^Unlock with .* next time/);
  device.refuses = true;
  await enter("a fine passphrase");
  await says("wasn’t set up. Press Open to go on without it.");
  expect($<HTMLInputElement>(".lock-screen input[type=checkbox]")!.checked).toBe(false);
  device.refuses = false;
  await click(/^Unlock with .* next time/);
  await click("Open");
  await until(() => !screen());
  device.refuses = true;
  await open();
  await until(() => control(/^Unlock with /)); // it was asked and closed, without a word
  expect(screen()!.querySelector(".gate-error, [role=alert]")?.textContent ?? "").toBe("");
  await click(/^Unlock with /);
  await says("Try again, or use the passphrase.");
  await click("Use the passphrase instead");
  await enter("a fine passphrase");
  await until(() => !screen());
});

test("a device that can't do it isn't offered it", async () => {
  await open();
  await says("Enter your passphrase");
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(control(/next time/)).toBeUndefined();
});

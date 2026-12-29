// @vitest-environment jsdom
/** The passphrase is asked for before the app, once, and for as long as the person wants not again. */

import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LockScreen } from "@/app/components/gate/LockScreen";
import { MemoryProvider } from "@/app/components/memory/MemoryProvider";
import { dropKept, keepChoice, lastChoice } from "@/lib/lock-store";
import { makeLock } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import type { Remote } from "@/lib/remote";
import { saveSettings } from "@/lib/settings";
import { useMemory } from "@/lib/use-memory";
import { FakeRemote } from "./fake-remote";
import { startDesk } from "./fake-server";
import { stubBrowser, until } from "./helpers";
import { $, control, press, type } from "./ui-app";

const DAY = 86_400_000;
let root: Root;
let remote: FakeRemote;
const onSignOut = vi.fn();

/** What is behind it, with what the app would use. */
function App() {
  const { memory, safe, unlock } = useMemory();
  return (
    <div className="app">
      <p>{memory ? "The memory is open" : "No memory"}</p>
      <button type="button" onClick={unlock}>Memory is locked</button>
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
        <LockScreen onSignOut={onSignOut}>
          <App />
        </LockScreen>
      </MemoryProvider>,
    ),
  );
}
const screen = () => $(".lock-screen");
const isBehind = () => $(".behind-lock")!.hasAttribute("inert");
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
  onSignOut.mockClear();
});
afterEach(() => void vi.useRealTimers());

test("a locked memory asks for the passphrase first, and is on once it is entered", async () => {
  await open();
  await until(() => screen()?.textContent?.includes("Enter your passphrase"));
  expect(isBehind()).toBe(true);
  await enter("a wrong passphrase");
  await until(() => screen()?.textContent?.includes("That passphrase isn’t right."));
  await enter("a fine passphrase");
  await until(() => !screen() && $(".app")!.textContent!.includes("The memory is open"));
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
  await until(() => $(".app")!.textContent!.includes("The memory is open"));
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

test("somebody can go on without it, and come back to it", async () => {
  await open();
  await until(() => control("Continue without memory"));
  await act(() => press("Continue without memory"));
  expect(screen()).toBeNull();
  expect($(".app")!.textContent).toContain("No memory");
  await act(() => press("Memory is locked"));
  await enter("a fine passphrase");
  await until(() => $(".app")!.textContent!.includes("The memory is open"));
  await act(() => press("Lock now")); // which asks again
  await until(() => screen()?.textContent?.includes("Enter your passphrase"));
  await act(() => press("Sign out"));
  expect(onSignOut).toHaveBeenCalledOnce();
});

test("nobody is asked without a passphrase, before set-up is done, or with the memory switched off", async () => {
  await open(new FakeRemote());
  await until(() => !screen());
  saveSettings({ ready: false });
  await open();
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(screen()).toBeNull();
  saveSettings({ ready: true, memory: { use: false, learn: false, since: 0 } });
  await open();
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(screen()).toBeNull();
});

test("when it can't be looked up, the app opens without the memory", async () => {
  const broken = new Proxy(remote, { get: (target, name) => (typeof target[name as keyof FakeRemote] === "function" ? async () => Promise.reject(new Error("No network.")) : target[name as keyof FakeRemote]) });
  await open(broken);
  await until(() => !screen());
  expect($(".app")!.textContent).toContain("No memory");
});

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { resolveModel, startCatalog } from "@/lib/catalog";
import { createWorkspace } from "@/lib/create-workspace";
import { Desk, setDesk } from "@/lib/desk";
import { remote } from "@/lib/remote";
import { excludedAnywhere, getSettings, saveModel, useModel } from "@/lib/settings";
import { ensureReadPermission, loadVaultLabel, rememberVault, removeEverything, saveVaultHandle, saveVaultLabel } from "@/lib/store";
import { closeWorkspace } from "@/lib/use-workspace";
import type { Workspace } from "@/lib/workspace";
import { ErrorPage } from "./components/ErrorPage";
import { Gate, type GatePhase } from "./components/gate/Gate";
import { Shell } from "./components/shell/Shell";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import type { Secrets } from "./lib/key";

interface Opened {
  workspace: Workspace;
  handle: FileSystemDirectoryHandle;
  /** Shared with the workspace, so a replaced key is used at once. */
  secrets: { current: Secrets };
}

const canceled = (err: unknown) => (err as Error)?.name === "AbortError";

export default function Page() {
  const [phase, setPhase] = useState<GatePhase>("loading");
  const [opened, setOpened] = useState<Opened | null>(null);
  const [secrets, setSecrets] = useState<Secrets | null>(null);
  const pref = useModel();
  const [vaultLabel, setVaultLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const prefRef = useRef(pref);
  prefRef.current = pref;
  const openedRef = useRef<Opened | null>(null);
  const deskRef = useRef<Desk | null>(null);

  /** Nothing opens before the settings are here: they say which folders to leave out. */
  const load = useCallback(async () => {
    setError(null);
    setPhase("loading");
    const desk = new Desk(remote);
    try {
      await desk.open();
      setDesk(desk);
      excludedAnywhere(getSettings()); // throws when they are there but can't be read
    } catch (err) {
      void desk.close();
      setError((err as Error).message);
      return setPhase("away");
    }
    deskRef.current = desk;
    setPhase("setup");
  }, []);
  useEffect(() => {
    if (!window.showDirectoryPicker) return setPhase("unsupported");
    setVaultLabel(loadVaultLabel());
    void load();
  }, [load]);
  const isLoaded = !["loading", "away", "unsupported"].includes(phase);
  useEffect(() => (isLoaded ? startCatalog() : undefined), [isLoaded]);

  /** Lets go of the vault, so another tab or another folder can take over. */
  const close = useCallback(async () => {
    const was = openedRef.current;
    openedRef.current = null;
    setOpened(null);
    if (was) await closeWorkspace(was.workspace);
  }, []);
  useEffect(() => () => void close().then(() => deskRef.current?.close()), [close]); // the last answer is saved first

  async function pickFolder(): Promise<FileSystemDirectoryHandle> {
    const dir = await window.showDirectoryPicker!({ mode: "read", id: "askvault-vault" });
    await saveVaultHandle(dir);
    saveVaultLabel(dir.name);
    setVaultLabel(dir.name);
    return dir;
  }

  async function openVault(handle: FileSystemDirectoryHandle, unlocked: Secrets) {
    setPhase("opening");
    setSecrets(unlocked);
    const held = { current: unlocked };
    try {
      const workspace = await createWorkspace({
        handle,
        vaultId: await rememberVault(handle),
        vaultLabel: handle.name,
        getSecrets: () => held.current,
        getModel: () => resolveModel(prefRef.current),
      });
      openedRef.current = { workspace, handle, secrets: held };
      setOpened(openedRef.current);
    } catch (err) {
      setError(`Your vault couldn’t be opened. ${(err as Error)?.message ?? ""} Close other askvault tabs, then choose the folder again.`);
      setPhase("pickFolder");
    }
  }

  /** Runs one step of the gate, with its button disabled and any error shown. */
  async function step(work: () => Promise<void>, explain: (err: unknown) => string) {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (err) {
      if (!canceled(err)) setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  const setup = (key: string, model: string) =>
    step(
      async () => {
        const dir = await pickFolder();
        saveModel(model);
        await openVault(dir, { openrouter: key });
      },
      (err) => `Setup couldn’t be finished. ${(err as Error)?.message ?? ""}`,
    );

  const choose = () =>
    step(
      async () => {
        const dir = await pickFolder();
        if (secrets) await openVault(dir, secrets);
      },
      () => "That folder couldn’t be opened. Choose it again, or pick another one.",
    );

  async function changeVault() {
    const now = openedRef.current?.secrets.current;
    if (!now) return;
    const dir = await pickFolder().catch((err) => {
      if (canceled(err)) return null;
      throw new Error("That folder couldn’t be opened. Your vault hasn’t changed.");
    });
    if (!dir) return;
    await close();
    await openVault(dir, now);
  }

  /** Lets go of the key and the folder. Chats, reports and settings stay. */
  async function lock() {
    setSecrets(null);
    setError(null);
    setPhase("setup");
    await close();
  }

  /** The workspace goes first: it holds the files that are deleted. */
  async function removeAll() {
    await close();
    await removeEverything();
    window.location.reload();
  }

  if (opened && secrets)
    return (
      <ErrorBoundary key={opened.workspace.vaultId} fallback={(error, retry) => <ErrorPage error={error} onRetry={retry} />}>
        <Shell
          workspace={opened.workspace}
          vaultLabel={opened.handle.name}
          secrets={secrets}
          onSecrets={(next) => {
            opened.secrets.current = next;
            setSecrets(next);
          }}
          pref={pref}
          onPref={saveModel}
          onLock={() => void lock()}
          onAllow={() => ensureReadPermission(opened.handle, { prompt: true })}
          onChangeVault={changeVault}
          onRemoveKey={() => void lock()}
          onRemoveAll={removeAll}
        />
      </ErrorBoundary>
    );
  return (
    <Gate
      phase={phase}
      vaultLabel={vaultLabel}
      error={error}
      busy={busy}
      onRetry={() => void load()}
      onSetup={(...args) => void setup(...args)}
      onPickFolder={() => void choose()}
    />
  );
}

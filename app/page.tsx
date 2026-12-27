"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { resolveModel, startCatalog } from "@/lib/catalog";
import { createWorkspace } from "@/lib/create-workspace";
import { saveSecrets, unlockSecrets, WrongPassphrase, type Secrets } from "@/lib/secrets";
import {
  clearKey,
  DEFAULT_MODEL,
  ensureReadPermission,
  loadKeyBlob,
  loadModel,
  loadVaultHandle,
  loadVaultLabel,
  rememberVault,
  removeEverything,
  saveModel,
  saveVaultHandle,
  saveVaultLabel,
} from "@/lib/store";
import { closeWorkspace } from "@/lib/use-workspace";
import type { Workspace } from "@/lib/workspace";
import { ErrorPage } from "./components/ErrorPage";
import { Gate, type GatePhase } from "./components/gate/Gate";
import { Shell } from "./components/shell/Shell";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";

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
  const [pref, setPref] = useState(DEFAULT_MODEL);
  const [vaultLabel, setVaultLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const prefRef = useRef(pref);
  prefRef.current = pref;
  const openedRef = useRef<Opened | null>(null);

  useEffect(() => {
    if (!window.showDirectoryPicker) return setPhase("unsupported");
    setPref(loadModel());
    setVaultLabel(loadVaultLabel());
    setPhase(loadKeyBlob() ? "locked" : "setup");
  }, []);
  useEffect(() => startCatalog(), []);
  // the choice of model is shared by every tab
  useEffect(() => {
    const follow = () => setPref(loadModel());
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, []);

  /** Lets go of the vault, so another tab or another folder can take over. */
  const close = useCallback(async () => {
    const was = openedRef.current;
    openedRef.current = null;
    setOpened(null);
    if (was) await closeWorkspace(was.workspace);
  }, []);
  useEffect(() => () => void close(), [close]);

  // when the key or everything is removed in another tab, this one mustn't keep going, or write chats back
  useEffect(() => {
    const follow = () => {
      if (!openedRef.current || loadKeyBlob()) return;
      setSecrets(null);
      setPhase("setup");
      void close();
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, [close]);

  const changePref = useCallback((model: string) => {
    saveModel(model);
    setPref(model);
  }, []);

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

  const setup = (key: string, passphrase: string, model: string) =>
    step(
      async () => {
        const dir = await pickFolder();
        const fresh: Secrets = { openrouter: key };
        await saveSecrets(fresh, passphrase);
        changePref(model);
        await openVault(dir, fresh);
      },
      (err) => `Setup couldn’t be finished. ${(err as Error)?.message ?? ""}`,
    );

  const unlock = (passphrase: string) =>
    step(
      async () => {
        const unlocked = await unlockSecrets(passphrase);
        setSecrets(unlocked);
        // the key is unlocked; from here only the folder can be a problem
        const stored = await loadVaultHandle().catch(() => null);
        const allowed = stored && (await ensureReadPermission(stored, { prompt: true }).catch(() => false));
        if (allowed) await openVault(stored, unlocked);
        else setPhase("pickFolder");
      },
      (err) => (err instanceof WrongPassphrase ? err.message : "The key couldn’t be unlocked. Reload the page and try again."),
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

  async function lock() {
    setSecrets(null);
    setError(null);
    setPhase("locked");
    await close();
  }

  /** Only the key goes. Chats, reports, settings and the vault choice stay. */
  async function removeKey() {
    clearKey();
    setSecrets(null);
    setError(null);
    setPhase("setup");
    await close();
  }

  /** The workspace goes first: it holds the files and the database that are deleted. */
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
          onPref={changePref}
          onLock={() => void lock()}
          onAllow={() => ensureReadPermission(opened.handle, { prompt: true })}
          onChangeVault={changeVault}
          onRemoveKey={() => void removeKey()}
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
      onSetup={(...args) => void setup(...args)}
      onUnlock={(pass) => void unlock(pass)}
      onPickFolder={() => void choose()}
      onRemoveKey={() => void removeKey()}
    />
  );
}

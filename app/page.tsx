"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { resolveModel, startCatalog } from "@/lib/catalog";
import { createWorkspace } from "@/lib/create-workspace";
import { canKeepFolder, folderName, type FolderSource } from "@/lib/folder";
import { ensureReadPermission, lastFolder } from "@/lib/folder-store";
import { saveSecrets, unlockSecrets, WrongPassphrase, type Secrets } from "@/lib/secrets";
import { clearKey, DEFAULT_MODEL, loadKeyBlob, loadModel, removeEverything, saveModel } from "@/lib/store";
import { closeWorkspace } from "@/lib/use-workspace";
import type { KnownVault } from "@/lib/vaults";
import type { Workspace } from "@/lib/workspace";
import { ErrorPage } from "./components/ErrorPage";
import { Gate, type GatePhase } from "./components/gate/Gate";
import { Shell } from "./components/shell/Shell";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";

interface Opened {
  workspace: Workspace;
  folder: FolderSource;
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
  const known = useRef<KnownVault[]>([]); // until they come from the person's database

  useEffect(() => {
    if (!canKeepFolder()) return setPhase("unsupported");
    setPref(loadModel());
    void lastFolder().then((last) => setVaultLabel((label) => label ?? last?.handle.name ?? null), () => {});
    setPhase(loadKeyBlob() ? "locked" : "setup");
  }, []);
  useEffect(() => startCatalog(), []);
  // the choice of model is shared by every tab
  useEffect(() => {
    const follow = () => setPref(loadModel());
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, []);

  /** Lets go of the vault, so another folder can take its place. */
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

  async function pickFolder(): Promise<FolderSource> {
    const handle = await window.showDirectoryPicker!({ mode: "read", id: "askvault-vault" });
    setVaultLabel(handle.name);
    return { kind: "handle", handle };
  }

  async function openVault(folder: FolderSource, unlocked: Secrets) {
    setPhase("opening");
    setSecrets(unlocked);
    try {
      const workspace = await createWorkspace({
        folder,
        known: known.current,
        saveVault: (vault) => void (known.current = [vault, ...known.current.filter((v) => v.id !== vault.id)]),
        getModel: () => resolveModel(prefRef.current),
      });
      openedRef.current = { workspace, folder };
      setOpened(openedRef.current);
    } catch (err) {
      setError(`Your vault couldn’t be opened. ${(err as Error)?.message ?? ""} Choose the folder again.`);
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
        const handle = (await lastFolder().catch(() => null))?.handle;
        const allowed = handle && (await ensureReadPermission(handle, { prompt: true }).catch(() => false));
        if (allowed) await openVault({ kind: "handle", handle }, unlocked);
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
    const now = secrets;
    if (!now || !openedRef.current) return;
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

  /** The workspace goes first, or it would write to what is deleted. */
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
          vaultLabel={folderName(opened.folder)}
          secrets={secrets}
          onSecrets={setSecrets}
          pref={pref}
          onPref={changePref}
          onLock={() => void lock()}
          onAllow={async () => opened.folder.kind === "handle" && ensureReadPermission(opened.folder.handle, { prompt: true })}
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

/** Puts an open vault together: which one it is, its engine, its files and thorough mode. */

import { createAnalysis } from "./analysis";
import { createEngine } from "./engine/client";
import { noNotes } from "./engine/none";
import type { Engine } from "./engine/protocol";
import { asHandle, folderName, type FolderSource } from "./folder";
import { keepFolder, vaultIn } from "./folder-store";
import type { SavedCopy } from "./saved-copy";
import { excludedIn, followOthers, getSettings, leaveOut } from "./settings";
import { isLeftOut, mayHaveFolder, walkNotes } from "./vault-browser";
import { createVaultFiles, type VaultFiles } from "./vault-files";
import { decide, describeVault, leftOutElsewhere, recognise, type KnownVault } from "./vaults";
import type { Workspace } from "./workspace";

/** Stands for the vault where there is none, so nothing said there looks as if it were about a vault. */
export const NO_VAULT = "none";

/** A folder was given as the one that is open, but it is another. */
export class OtherVault extends Error {}

export interface WorkspaceOptions {
  /** Null opens askvault without notes. */
  folder: FolderSource | null;
  /** Opens these saved notes instead of a folder. */
  copy?: SavedCopy;
  /** Every vault the person has opened, on any computer. */
  known: KnownVault[];
  saveVault: (vault: KnownVault) => void | Promise<void>;
  /**
   * Asked when it isn't certain which vault this is. Null means none of them. Without
   * this the folder counts as a new vault, and everything that any vault leaves out is left out.
   */
  askWhich?: (maybe: KnownVault[]) => Promise<KnownVault | null>;
  /** Chosen just now, before anything was read. Missing keeps what was chosen before. */
  leftOut?: string[];
  /**
   * Asked for a vault that the person never opened, unless `leftOut` says it already.
   * Null leaves out what follows from their other vaults. Rejecting it opens nothing.
   */
  askLeftOut?: () => Promise<string[] | null>;
  getModel: () => string;
}

/** The settings have to be loaded before this: they say which folders are left out. */
export async function createWorkspace(opts: WorkspaceOptions): Promise<Workspace> {
  const { folder, copy } = opts;
  if (copy) return openedCopy(copy, opts);
  if (!folder) return { vaultId: NO_VAULT, engine: noNotes, analysis: analysisFor(noNotes, NO_VAULT, "", opts), files: NO_FILES, folder: null };

  let root = asHandle(folder);
  const vault = await identify(folder, root, opts);
  const engine = await createEngine(folder, vault.id);
  const files = createVaultFiles(() => root, () => excludedIn(getSettings(), vault.id));
  const workspace: Workspace = {
    vaultId: vault.id,
    files,
    folder,
    engine: {
      ...engine,
      async setFolder(next) {
        const nextRoot = asHandle(next);
        const paths = await pathsIn(nextRoot);
        if (paths && "new" in recognise(folderName(next), paths, [vault]))
          throw new OtherVault(`"${folderName(next)}" doesn't look like the vault "${vault.name}". Open it as another vault instead.`);
        root = nextRoot;
        workspace.folder = next;
        files.refresh();
        await keep(vault.id, next);
        return engine.setFolder(next);
      },
    },
    analysis: null!,
  };
  workspace.analysis = analysisFor(workspace.engine, vault.id, vault.name, opts);
  return workspace;
}

/** The vault is known, and nothing about it is saved, since this isn't its folder. */
async function openedCopy({ vaultId, source, at, missing }: SavedCopy, opts: WorkspaceOptions): Promise<Workspace> {
  const root = asHandle(source);
  // the same rule as for a folder: what was left out of these notes elsewhere since the last time stays out here
  const here = { id: vaultId, name: source.name, paths: source.files.map((f) => f.path), isCertain: true, has: (f: string) => mayHaveFolder(root, f) };
  followOthers(vaultId, await leftOutElsewhere(here, opts.known, getSettings()));
  const engine = await createEngine(source, vaultId);
  const files = createVaultFiles(() => root, () => excludedIn(getSettings(), vaultId));
  return { vaultId, engine, files, folder: source, copy: { at, missing }, analysis: analysisFor(engine, vaultId, source.name, opts) };
}

/** Finds out which vault this is, and saves that before anything in it is read. */
async function identify(folder: FolderSource, root: FileSystemDirectoryHandle, { known, askWhich, saveVault, leftOut, askLeftOut }: WorkspaceOptions): Promise<KnownVault> {
  const name = folderName(folder);
  const paths = await pathsIn(root);
  const linked = folder.kind === "handle" ? await vaultIn(folder.handle).catch(() => null) : null;
  let decision = decide(name, paths, known, linked);
  if ("ask" in decision && askWhich) {
    const chosen = await askWhich(decision.ask);
    decision = chosen ? { id: chosen.id, isCertain: true } : { new: true };
  }
  const old = "id" in decision ? decision.id : null;
  const here = { id: old, name, paths, isCertain: "id" in decision && decision.isCertain, inDoubt: "ask" in decision, has: (f: string) => mayHaveFolder(root, f) };
  const id = old ?? crypto.randomUUID();
  const before = known.find((v) => v.id === id);
  const chosen = leftOut ?? (before ? null : await askLeftOut?.()); // rejects as well when the folder can't be read
  // before the vault is saved, or closing the tab in between would lose the list
  followOthers(id, await leftOutElsewhere(here, known, getSettings()));
  if (chosen) {
    // a folder that isn't here yet, or has no notes so far, wasn't there to be ticked
    const unseen = excludedIn(getSettings(), id).filter((f) => !isLeftOut(f, chosen) && !paths?.some((path) => isLeftOut(path, [f])));
    leaveOut(id, [...chosen, ...unseen]);
  }
  const vault = paths
    ? describeVault(id, name, paths, excludedIn(getSettings(), id))
    : { notes: 0, sample: [], ...before, id, name, openedAt: Date.now() };
  await saveVault(vault);
  await keep(id, folder);
  return vault;
}

/** Every note, also in folders that are left out: this only compares names, here on this computer. Null when the folder can't be read. */
const pathsIn = (root: FileSystemDirectoryHandle) =>
  walkNotes(root, []).then(
    (notes) => notes.map((n) => n.path),
    () => null,
  );

/** Without this the folder only has to be chosen again the next time, so it may fail. */
const keep = async (vaultId: string, source: FolderSource) => {
  if (source.kind === "handle") await keepFolder(vaultId, source.handle).catch(() => {});
};

const analysisFor = (engine: Engine, vaultId: string, vaultLabel: string, { getModel }: WorkspaceOptions) =>
  createAnalysis({
    engine,
    vaultId,
    vaultLabel,
    getModel,
    allowTraining: () => getSettings().allowTraining,
    getLeftOut: () => excludedIn(getSettings(), vaultId),
  });

const NO_FILES: VaultFiles = {
  list: async () => [],
  find: async () => null,
  open: async (path) => {
    throw new Error(`"${path}" can't be opened, because your notes aren't open here.`);
  },
  refresh() {},
};

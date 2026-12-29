/** Puts the parts of an open vault together: the engine, thorough mode and its files. */

import { createAnalysis } from "./analysis";
import { createEngine } from "./engine/client";
import { excludedIn, getSettings } from "./settings";
import { createVaultFiles } from "./vault-files";
import type { Workspace } from "./workspace";

export async function createWorkspace(opts: {
  handle: FileSystemDirectoryHandle;
  vaultId: string;
  vaultLabel: string;
  getSecrets: () => { openrouter: string };
  getModel: () => string;
}): Promise<Workspace> {
  const engine = await createEngine(opts.handle, opts.vaultId);
  return {
    vaultId: opts.vaultId,
    engine,
    analysis: createAnalysis({
      engine,
      vaultId: opts.vaultId,
      vaultLabel: opts.vaultLabel,
      getApiKey: () => opts.getSecrets().openrouter,
      getModel: opts.getModel,
      allowTraining: () => getSettings().allowTraining,
      getLeftOut: () => excludedIn(getSettings(), opts.vaultId),
    }),
    files: createVaultFiles(opts.handle, () => excludedIn(getSettings(), opts.vaultId)),
  };
}

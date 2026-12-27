/** Puts the three parts of an unlocked vault together: the engine, thorough mode and storage. */

import { createAnalysis } from "./analysis";
import { createEngine } from "./engine/client";
import type { Secrets } from "./secrets";
import { excludedIn, getSettings } from "./settings";
import { createStorage } from "./storage";
import { createVaultFiles } from "./vault-files";
import type { Workspace } from "./workspace";

export async function createWorkspace(opts: {
  handle: FileSystemDirectoryHandle;
  vaultId: string;
  vaultLabel: string;
  getSecrets: () => Secrets;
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
    storage: createStorage({ vault: opts.handle, getSecrets: opts.getSecrets }),
    files: createVaultFiles(opts.handle, () => excludedIn(getSettings(), opts.vaultId)),
  };
}

/** What an open vault gives the interface. */

import type { Analysis } from "./analysis/types";
import type { Engine } from "./engine/protocol";
import type { FolderSource } from "./folder";
import type { VaultFiles } from "./vault-files";

export interface Workspace {
  vaultId: string;
  engine: Engine;
  analysis: Analysis;
  files: VaultFiles;
  /** Null without notes. */
  folder: FolderSource | null;
}

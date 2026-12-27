/** What an unlocked vault gives the interface. */

import type { Analysis } from "./analysis/types";
import type { Engine } from "./engine/protocol";
import type { Storage } from "./storage/types";
import type { VaultFiles } from "./vault-files";

export interface Workspace {
  vaultId: string;
  engine: Engine;
  analysis: Analysis;
  storage: Storage;
  files: VaultFiles;
}

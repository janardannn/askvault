/** What an unlocked vault gives the interface. */

import type { Analysis } from "./analysis/types";
import type { Engine } from "./engine/protocol";
import type { Storage } from "./storage/types";

export interface Workspace {
  vaultId: string;
  engine: Engine;
  analysis: Analysis;
  storage: Storage;
}

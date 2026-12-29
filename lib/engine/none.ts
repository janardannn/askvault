/** The engine of a browser that has no notes open. It answers like an empty vault, so the chats work as ever. */

import { EngineError } from "./errors";
import type { Engine, IndexStatus } from "./protocol";

export const NO_NOTES = "Your notes aren't open here.";

/** 0 for "never", since null means that the first look is still going on. */
const STATUS: IndexStatus = { state: "idle", notes: 0, sections: 0, embedded: 0, failed: [], message: NO_NOTES, updatedAt: 0 };
const status = async () => ({ ...STATUS, failed: [] });

export const noNotes: Engine = {
  configure: async () => {},
  sync: status,
  rebuild: status,
  status,
  onStatus: () => () => {},
  // a folder needs an engine of its own
  setFolder: status,
  search: async () => [],
  relevant: async () => [],
  findExact: async () => ({ matches: 0, notes: 0, hits: [] }),
  listNotes: async () => ({ total: 0, notes: [] }),
  readNote: async () => {
    throw new EngineError(NO_NOTES, "folder");
  },
  related: async () => [],
  facets: async () => ({ folders: [], tags: [] }),
  estimateEmbedding: async () => ({ sections: 0, tokens: 0, ready: true }),
  recall: async (places) => places.map(() => null),
  close: async () => {},
};

export const hasNotes = (engine: Engine): boolean => engine !== noNotes;

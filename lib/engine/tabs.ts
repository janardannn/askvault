/**
 * The other askvault tabs of this browser. Two of them may have the same vault
 * open, but only one at a time may pay for embeddings. The others hear what it made.
 */

import type { Vectors } from "./pack";

export interface Tabs {
  /** Runs `work` while no other tab makes embeddings with this model. `waited` tells whether another one did until now. */
  alone(model: string, signal: AbortSignal, work: (waited: boolean) => Promise<void>): Promise<void>;
  tell(model: string, vectors: Vectors): void;
  listen(cb: (model: string, vectors: Vectors) => void): void;
  close(): void;
}

export const NO_TABS: Tabs = { alone: (_model, _signal, work) => work(false), tell() {}, listen() {}, close() {} };

export function browserTabs(vaultId: string, locks: LockManager | undefined = navigator.locks): Tabs {
  const name = `askvault-embeddings-${vaultId}`;
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(name);
  return {
    async alone(model, signal, work) {
      if (!locks) return work(false);
      const lock = `${name}-${model}`;
      let ran = false;
      await locks.request(lock, { ifAvailable: true }, async (free) => {
        if (!free) return;
        ran = true;
        await work(false);
      });
      if (!ran) await locks.request(lock, { signal }, () => work(true));
    },
    tell: (model, vectors) => channel?.postMessage({ model, vectors }),
    listen(cb) {
      if (channel) channel.onmessage = ({ data }) => cb(data.model, data.vectors);
    },
    close: () => channel?.close(),
  };
}

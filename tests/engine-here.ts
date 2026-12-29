/** The real search engine in this process, behind the same messages as in the browser. For tests in which the page and the notes have to fit together. */
import { EngineCore } from "@/lib/engine/core";
import { connect, type EnginePort } from "@/lib/engine/client";
import type { Engine } from "@/lib/engine/protocol";
import { serve, type Reply, type Request } from "@/lib/engine/serve";
import { asHandle, type FolderSource } from "@/lib/folder";
import { memoryDb } from "./engine-fakes";
import { memoryShelf } from "./fake-vectors";

/** Takes the place of `createEngine`. */
export async function engineHere(source: FolderSource): Promise<Engine> {
  const tell = (data: Reply) => queueMicrotask(() => port.onmessage?.({ data } as MessageEvent<Reply>));
  const core = new EngineCore({ db: memoryDb(), root: asHandle(source), shelf: memoryShelf().shelf, onStatus: (status) => tell({ status }), wait: async () => {} });
  const answer = serve(core, tell);
  const port: EnginePort = { onmessage: null, onerror: null, terminate() {}, postMessage: (message) => void answer(message as Request) };
  return connect(port);
}

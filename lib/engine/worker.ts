/** Runs the engine away from the page, so searching never freezes it. Its index is in memory and goes with it. */

import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { asHandle } from "../folder";
import { EngineCore } from "./core";
import { serve, type Opening, type Reply, type Request } from "./serve";
import { remoteShelf } from "./shelf";
import { browserTabs } from "./tabs";

const port = self as unknown as {
  postMessage(reply: Reply): void;
  onmessage: ((e: MessageEvent<Request | Opening>) => void) | null;
};

let answer: Promise<(request: Request) => Promise<void>>;

port.onmessage = ({ data }) => {
  if ("open" in data) answer = open(data.open);
  else
    answer.then(
      (serve) => serve(data),
      (err) => port.postMessage({ id: data.id, error: `askvault couldn't start its search engine in this browser (${err?.message || err}). Reload the page to try again.` }),
    );
};

async function open({ source, vaultId }: Opening["open"]) {
  const sqlite3 = await sqlite3InitModule();
  const core = new EngineCore({
    db: new sqlite3.oo1.DB(":memory:"),
    root: asHandle(source),
    shelf: remoteShelf("", vaultId),
    tabs: browserTabs(vaultId),
    onStatus: (status) => port.postMessage({ status }),
  });
  return serve(core, (reply) => port.postMessage(reply));
}

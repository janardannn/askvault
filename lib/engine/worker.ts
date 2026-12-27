/** Runs the engine away from the page, so searching never freezes it. */

import { EngineHost } from "./host";
import { opfsStore } from "./opfs";
import { serve, type Opening, type Reply, type Request } from "./serve";

const port = self as unknown as {
  postMessage(reply: Reply): void;
  onmessage: ((e: MessageEvent<Request | Opening>) => void) | null;
};

let receive: (request: Request) => Promise<void>;

port.onmessage = ({ data }) => {
  if (!("open" in data)) return void receive(data);
  const { handle, vaultId } = data.open;
  const host = new EngineHost({
    root: handle,
    vaultId,
    locks: navigator.locks,
    store: opfsStore(vaultId),
    onStatus: (status) => port.postMessage({ status }),
  });
  const started = host.start();
  const answer = serve(host, (reply) => port.postMessage(reply));
  receive = async (request) => {
    await started;
    await answer(request);
  };
};

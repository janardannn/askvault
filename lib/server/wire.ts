/** Connections to a person's database. It may belong to someone who means harm, so each leads only where it was checked to lead, and none can bring in more than fits. */

import { connect, Socket } from "node:net";
import { TURSO } from "./address";

/** For one answer. The largest that askvault asks for is a page of rows, or one item of 5 MB, which Postgres sends twice as large. */
const MOST_BYTES = 16_000_000;
const LOOK_EVERY = 25;
const REAL_QUESTION = 60; // bytes; less than that is only the encryption keeping itself up

export class Wire {
  /** How much each had brought in when it got its last question. */
  readonly #sockets = new Map<Socket, number>();

  constructor(
    readonly ip: string,
    readonly port: number,
    /** For a driver that never calls `asks`: takes whatever is sent for a question. A server that means harm can make us send something. */
    readonly guess = false,
  ) {}

  /** A question goes out here, or on the encrypted end of it. What comes in from now on is the answer. */
  asks({ localPort }: Pick<Socket, "localPort">) {
    for (const socket of this.#sockets.keys()) if (socket.localPort === localPort) this.#sockets.set(socket, socket.bytesRead);
  }

  /** Not connected yet. */
  socket(): Socket {
    return this.#watch(new Socket());
  }

  /** On its way to the one address. */
  dial(): Socket {
    const socket = connect({ host: this.ip, port: this.port });
    socket.setNoDelay(true);
    return this.#watch(socket);
  }

  /** Ends all of them at once. */
  cut() {
    for (const socket of this.#sockets.keys()) socket.destroy();
  }

  #watch(socket: Socket): Socket {
    this.#sockets.set(socket, 0);
    let sent = 0;
    const timer = setInterval(() => {
      if (this.guess && socket.bytesWritten - sent >= REAL_QUESTION) {
        sent = socket.bytesWritten;
        this.#sockets.set(socket, socket.bytesRead);
      } else if (socket.bytesRead - this.#sockets.get(socket)! > MOST_BYTES) socket.destroy(new Error("The database sent too much."));
    }, LOOK_EVERY);
    timer.unref();
    socket.once("close", () => {
      clearInterval(timer);
      this.#sockets.delete(socket);
    });
    return socket;
  }
}

/** The same for Turso, which is spoken to over HTTPS. */
export function guardedFetch(cut: AbortSignal, most = MOST_BYTES): typeof fetch {
  return async (input, init) => {
    const { protocol, hostname, port } = new URL(input instanceof Request ? input.url : input);
    // an answer can name another server for what comes next, and the token would go there as well
    if (protocol !== "https:" || port || !TURSO.test(hostname)) throw new Error("The database named an address that isn't Turso's.");
    const response = await fetch(input, { ...init, redirect: "error", signal: cut });
    let came = 0;
    const counted = response.body?.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          if ((came += chunk.length) > most) controller.error(new Error("The database sent too much."));
          else controller.enqueue(chunk);
        },
      }),
    );
    return new Response(counted ?? null, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

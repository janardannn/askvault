/** Connections to a person's database. It may belong to someone who means harm, so each leads only where it was checked to lead, and none can bring in more than fits. */

import { connect, Socket } from "node:net";

/** For one answer. What askvault asks for at once is far below it. */
const MOST_BYTES = 64_000_000;
const LOOK_EVERY = 100;
const REAL_QUESTION = 60; // bytes; less than that is only the encryption keeping itself up

export class Wire {
  readonly #sockets = new Set<Socket>();

  constructor(
    readonly ip: string,
    readonly port: number,
    readonly most = MOST_BYTES,
  ) {}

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
    for (const socket of this.#sockets) socket.destroy();
  }

  #watch(socket: Socket): Socket {
    this.#sockets.add(socket);
    let [asked, from] = [0, 0];
    const timer = setInterval(() => {
      if (socket.bytesWritten - asked >= REAL_QUESTION) [asked, from] = [socket.bytesWritten, socket.bytesRead];
      else if (socket.bytesRead - from > this.most) socket.destroy(new Error("The database sent too much."));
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

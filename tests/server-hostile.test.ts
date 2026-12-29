/** People bring their own database, so it can be a program of somebody who means harm. These only pretend to be Postgres. */
import { createServer, type AddressInfo, type Socket } from "node:net";
import { afterEach, expect, test } from "vitest";
import { newDataKey } from "@/lib/server/crypto";
import { openStore, type Store } from "@/lib/server/store";

const cleanUp: (() => unknown)[] = [];
afterEach(async () => {
  for (const work of cleanUp.splice(0)) await work();
});

const message = (type: string, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head.write(type, "latin1");
  head.writeInt32BE(4 + body.length, 1);
  return Buffer.concat([head, body]);
};
const [HELLO, PARSED, READY] = [message("R", Buffer.alloc(4)), Buffer.concat([message("1"), message("2")]), message("Z", Buffer.from("I"))];

/** Lets anyone in, and answers each question with `answer`. */
async function pretender(answer: (socket: Socket, question: Buffer) => void): Promise<{ store: Store; sent: () => number }> {
  let sent = () => 0;
  const server = createServer((socket) => {
    sent = () => socket.bytesWritten;
    socket.on("error", () => {});
    socket.once("data", () => {
      socket.write(Buffer.concat([HELLO, READY]));
      socket.on("data", (question) => answer(socket, question));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const store = openStore({ kind: "postgresql", host: "127.0.0.1", port, name: "x", user: "x", password: "x", local: true }, { dataKey: newDataKey(), ip: "127.0.0.1", certified: true });
  cleanUp.push(() => store.close(), () => server.close());
  return { store, sent: () => sent() };
}

test("an answer that makes us write in the middle of it is cut off like any other", async () => {
  const MOST = 600_000_000;
  const copy = message("G", Buffer.from([0, 0, 0])); // "send me your data", which the driver refuses with a few words
  const row = message("D", Buffer.concat([Buffer.from([0, 1, 0, 0x0f, 0, 0]), Buffer.alloc(0x0f0000)]));
  let going = false;
  const { store, sent } = await pretender((socket) => {
    if (going) return;
    going = true;
    socket.write(PARSED);
    let pieces = 0;
    const more = () => {
      while (!socket.destroyed && socket.bytesWritten < MOST) if (!socket.write(++pieces % 5 ? row : Buffer.concat([copy, copy, copy]))) return void socket.once("drain", more);
      socket.destroy();
    };
    more();
  });
  await expect(store.versions(["chat"])).rejects.toMatchObject({ why: "away" });
  expect(sent()).toBeLessThan(300_000_000);
}, 60_000);

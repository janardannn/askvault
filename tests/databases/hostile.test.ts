/** Databases that go away, and servers that only pretend to be one. Strangers may sign up, so their "database" can be anything. */
import { readFileSync } from "node:fs";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { TLSSocket } from "node:tls";
import { createConnection } from "mariadb";
import { afterEach, expect, test } from "vitest";
import type { DatabaseKind } from "@/lib/api";
import type { Address } from "@/lib/server/address";
import { newDataKey } from "@/lib/server/crypto";
import { DatabaseTrouble } from "@/lib/server/database-trouble";
import { openStore } from "@/lib/server/store";

const { TEST_PASSWORD: password = "", TEST_NAME: host = "", TEST_CA = "", TEST_KEY = "" } = process.env;
const [ca, key] = [readFileSync(TEST_CA, "utf8"), readFileSync(TEST_KEY, "utf8")];

const cleanUp: (() => void)[] = [];
afterEach(() => cleanUp.splice(0).forEach((work) => work()));

/** A server on this computer, with a way to end it and to start it again. */
async function listen(talk: (socket: Socket) => void, port = 0): Promise<{ port: number; seen: () => number; stop: () => Promise<void> }> {
  const sockets = new Set<Socket>();
  let seen = 0;
  const server: Server = createServer((socket) => {
    seen++;
    sockets.add(socket);
    socket.on("error", () => {});
    talk(socket);
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const stop = () =>
    new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    });
  cleanUp.push(() => void stop());
  return { port: (server.address() as AddressInfo).port, seen: () => seen, stop };
}

const at = (kind: DatabaseKind, port: number, more: Partial<Address> = {}): Address => ({ kind, host, port, name: "hostile", user: kind === "mysql" ? "askvault" : "postgres", password, ...more });
const why = async (work: Promise<unknown>) => {
  const err = await work.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DatabaseTrouble);
  return (err as DatabaseTrouble).why;
};

for (const [kind, port] of [["postgresql", process.env.TEST_POSTGRES_PORT], ["mysql", process.env.TEST_MYSQL_PORT]] as const) {
  test.runIf(port)(`${kind}: a database that goes away gives a sentence, crashes nothing, and works again when it is back`, async () => {
    const through = (socket: Socket) => {
      const real = connect(Number(port), "127.0.0.1");
      real.on("error", () => socket.destroy());
      real.on("close", () => socket.destroy());
      socket.on("close", () => real.destroy());
      socket.pipe(real).pipe(socket);
    };
    const proxy = await listen(through);
    const store = openStore(at(kind, proxy.port), { dataKey: newDataKey(), ip: "127.0.0.1", certified: true, ca });
    await store.setUp({ erase: true });
    await store.save({ kind: "chat", id: "a", base: 0, body: Buffer.from("one"), token: "1" });
    await proxy.stop();
    expect(await why(store.versions(["chat"]))).toBe("away");
    expect(await why(store.save({ kind: "chat", id: "a", base: 1, body: Buffer.from("two"), token: "2" }))).toBe("away");
    // by now a pool has given up in the background as well, which must not end the server
    await new Promise((resolve) => setTimeout(resolve, 12_000));
    await listen(through, proxy.port);
    await expect.poll(() => store.versions(["chat"]).catch(() => null), { timeout: 20_000, interval: 500 }).toMatchObject([{ id: "a", version: 1 }]);
    await store.wipe();
    await store.close();
  }, 90_000);

  test(`${kind}: a server that takes the connection and says nothing isn't waited for`, async () => {
    const silent = await listen(() => {});
    const store = openStore(at(kind, silent.port), { dataKey: newDataKey(), ip: "127.0.0.1", certified: true, ca });
    const started = Date.now();
    expect(await why(store.holds())).toBe("away");
    expect(Date.now() - started).toBeLessThan(20_000);
    await store.close();
  }, 40_000);
}

test("Postgres that offers no encryption never gets to see the password", async () => {
  let heard = "";
  const plain = await listen((socket) => socket.on("data", (data) => ((heard += data.toString("latin1")), socket.write("N"))));
  const store = openStore(at("postgresql", plain.port), { dataKey: newDataKey(), ip: "127.0.0.1", certified: false });
  expect(await why(store.holds())).toBe("plain");
  expect(heard).toHaveLength(8); // only the question whether it can encrypt
  await store.close();
});

/** Says hello like Postgres, and then answers the first question without ever coming to an end. */
function endless(socket: Socket | TLSSocket) {
  let greeted = false;
  socket.on("data", () => {
    if (!greeted) socket.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]));
    else {
      // one row that claims to have a gigabyte
      socket.write(Buffer.from([0x31, 0, 0, 0, 4, 0x32, 0, 0, 0, 4, 0x44, 0x40, 0, 0, 0]));
      const chunk = Buffer.alloc(1_000_000);
      const more = () => {
        while (!socket.destroyed && socket.write(chunk));
      };
      socket.on("drain", more);
      more();
    }
    greeted = true;
  });
}

test.each([false, true])("an answer without end is cut off (encrypted: %s)", async (encrypted) => {
  let sent = () => 0;
  const server = await listen((socket) => {
    sent = () => socket.bytesWritten;
    if (!encrypted) return endless(socket);
    socket.once("data", () => {
      socket.write("S");
      const secure = new TLSSocket(socket, { isServer: true, key, cert: ca });
      secure.on("error", () => {});
      endless(secure);
    });
  });
  const address = at("postgresql", server.port, encrypted ? {} : { host: "127.0.0.1", local: true });
  const store = openStore(address, { dataKey: newDataKey(), ip: "127.0.0.1", certified: true, ca });
  const started = Date.now();
  expect(await why(store.holds())).toBe("away");
  expect(Date.now() - started).toBeLessThan(20_000);
  expect(sent()).toBeLessThan(900_000_000); // it was stopped, and didn't just come to an end
  await store.close();
}, 40_000);

// ---- a MySQL server that wants to send us somewhere else ---------------------------

const packet = (number: number, body: Buffer) => Buffer.concat([Buffer.from([body.length & 255, body.length >> 8, body.length >> 16, number]), body]);
const word = (text: string) => Buffer.concat([Buffer.from([text.length]), Buffer.from(text)]);

/** Greets, encrypts, says yes to any password, and names another address to go on to. */
function sendsOn(target: number) {
  const greeting = Buffer.concat([
    Buffer.from([10]), Buffer.from("11.8.0-MariaDB\0"), Buffer.from([1, 0, 0, 0]), Buffer.from("abcdefgh\0"),
    // it can do everything, among it encryption and telling about its session
    Buffer.from([0xff, 0xff, 45, 2, 0, 0xff, 0xff, 21]), Buffer.alloc(10), Buffer.from("ijklmnopqrst\0"), Buffer.from("mysql_native_password\0"),
  ]);
  const redirect = Buffer.concat([word("redirect_url"), word(`mysql://127.0.0.1:${target}`)]);
  const change = Buffer.concat([Buffer.from([0, redirect.length]), redirect]);
  const yes = Buffer.concat([Buffer.from([0, 0, 0, 0x02, 0x40, 0, 0]), word(""), Buffer.from([change.length]), change]);
  return (socket: Socket) => {
    socket.write(packet(0, greeting));
    socket.once("data", (data) => {
      socket.pause();
      socket.unshift(data.subarray(36)); // after the wish to encrypt comes the start of the encryption
      const secure = new TLSSocket(socket, { isServer: true, key, cert: ca });
      secure.on("error", () => {});
      secure.on("data", (data) => secure.write(packet(data[3] + 1, yes)));
    });
  };
}

test("MySQL that sends us on to another address isn't followed", async () => {
  const inside = await listen((socket) => socket.destroy());
  const tricky = await listen(sendsOn(inside.port));
  // the trick works on a driver with its usual settings, or this test would prove nothing
  await createConnection({ host: "127.0.0.1", port: tricky.port, user: "askvault", password, ssl: { ca, servername: host } as object, connectTimeout: 2_000 }).then((c) => c.destroy(), () => {});
  expect(inside.seen()).toBe(1);

  const store = openStore(at("mysql", tricky.port), { dataKey: newDataKey(), ip: "127.0.0.1", certified: true, ca });
  await store.holds().catch(() => {});
  await store.close();
  expect(inside.seen()).toBe(1);
}, 60_000);

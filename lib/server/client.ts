/** Opens a person's database with Prisma, whichever kind it is. */

import type { EventEmitter } from "node:events";
import { isIP, type Socket } from "node:net";
import { rootCertificates } from "node:tls";
import type { Address } from "./address";
import type { PrismaClient } from "./generated/postgresql/client";
import { guardedFetch, Wire } from "./wire";

/** The clients of all kinds have the same one model, so one type does for them. */
export type Db = PrismaClient;

export interface Way {
  /** The address that was checked. Null for Turso, whose name can't lead anywhere else. */
  ip: string | null;
  /** False: encrypted, but nobody vouches for who is on the other side. */
  certified: boolean;
  /** Vouches for it instead of the known authorities. For tests. */
  ca?: string;
}

export interface Opened {
  db: Promise<Db>;
  /** Ends every connection at once, also one that is in the middle of something. */
  cut(): void;
}

const MOST_CONNECTIONS = 3;
const CONNECT_WITHIN = 10_000;
const ANSWER_WITHIN = 30_000;
const IDLE = 30_000;

export function openDatabase(address: Address, { ip, certified, ca }: Way): Opened {
  const { kind, host, port, name: database, user, password, local } = address;
  if (kind === "sqlite") {
    const cut = new AbortController();
    return { db: turso(host, password, cut.signal), cut: () => cut.abort() };
  }
  if (!ip) throw new Error("An address has to be checked first.");

  const wire = new Wire(ip, port, kind === "sqlserver");
  // the certificate has to be for the name, although the connection goes to the address behind it
  const name = isIP(host) ? { host } : { servername: host };
  const tls = { ...name, rejectUnauthorized: certified, ca: ca ?? [...rootCertificates] };
  const opens = {
    async postgresql() {
      const [{ PrismaPg }, { PrismaClient }] = await Promise.all([import("@prisma/adapter-pg"), import("./generated/postgresql/client")]);
      const adapter = new PrismaPg({
        ...{ host: ip, port, user, password, database },
        ssl: local ? false : tls,
        stream: () => wire.socket(),
        ...{ max: MOST_CONNECTIONS, connectionTimeoutMillis: CONNECT_WITHIN, query_timeout: ANSWER_WITHIN, idleTimeoutMillis: IDLE },
      });
      return new PrismaClient({ adapter: counted(adapter, wire, (one) => one.connection.stream), errorFormat: "minimal" });
    },
    async mysql() {
      const [{ createConnection }, { PrismaMariaDb }, { PrismaClient }] = await Promise.all([import("mariadb"), import("@prisma/adapter-mariadb"), import("./generated/mysql/client")]);
      const way = {
        ...{ host: ip, port, user, password, database },
        ssl: local ? false : tls,
        allowPublicKeyRetrieval: !!local,
        stream: () => wire.dial(),
        // a server could send us on to another address, or ask for a file of ours
        ...{ permitRedirect: false, permitLocalInfile: false },
        connectTimeout: CONNECT_WITHIN,
      };
      // the pool would try again and again, and then only say that it took too long
      await (await createConnection(way)).end();
      const adapter = new PrismaMariaDb({ ...way, connectionLimit: MOST_CONNECTIONS, minimumIdle: 1, acquireTimeout: CONNECT_WITHIN + 1_000, idleTimeout: IDLE / 1000 });
      return new PrismaClient({ adapter: counted(adapter, wire, (one) => one.socket), errorFormat: "minimal" }) as unknown as Db;
    },
    async sqlserver() {
      const [{ PrismaMssql }, { PrismaClient }] = await Promise.all([import("@prisma/adapter-mssql"), import("./generated/sqlserver/client")]);
      const adapter = new PrismaMssql({
        ...{ server: host, port, user, password, database, connectionTimeout: CONNECT_WITHIN, requestTimeout: ANSWER_WITHIN },
        pool: { max: MOST_CONNECTIONS, min: 0, idleTimeoutMillis: IDLE },
        options: {
          encrypt: !local,
          trustServerCertificate: !certified,
          ...(!isIP(host) && { serverName: host }),
          ...(ca && { cryptoCredentialsDetails: { ca } }),
          // used for a server's "go on to another address" as well, so that one leads nowhere new
          connector: async () => {
            const socket = wire.dial();
            await new Promise((resolve, reject) => socket.once("connect", resolve).once("error", reject));
            return socket;
          },
        },
      });
      return new PrismaClient({ adapter, errorFormat: "minimal" }) as unknown as Db;
    },
  };
  return { db: opens[kind](), cut: () => wire.cut() };
}

/** Tells the wire whenever a connection gets a question. Both drivers have a name for it, and neither has a type for its socket. */
function counted<T extends { connect(): Promise<{ underlyingDriver(): object }> }>(adapter: T, wire: Wire, socketOf: (connection: any) => Socket): T {
  const connect = adapter.connect.bind(adapter);
  adapter.connect = async () => {
    const opened = await connect();
    (opened.underlyingDriver() as EventEmitter).on("acquire", (connection) => wire.asks(socketOf(connection)));
    return opened;
  };
  return adapter;
}

/** The way for browsers and the like, because the other one needs a program that Vercel leaves out. */
async function turso(host: string, authToken: string, cut: AbortSignal): Promise<Db> {
  const [{ PrismaLibSql }, { PrismaClient }] = await Promise.all([import("@prisma/adapter-libsql/web"), import("./generated/sqlite/client")]);
  return new PrismaClient({ adapter: new PrismaLibSql({ url: `https://${host}`, authToken, fetch: guardedFetch(cut) }), errorFormat: "minimal" }) as unknown as Db;
}

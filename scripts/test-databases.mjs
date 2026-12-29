/**
 * Runs the tests in tests/databases against real servers, and takes the servers away again.
 * Postgres comes from Docker, MySQL from a `mysqld` on this computer or from Docker, and SQL Server
 * from Docker, but only when its image is there already. Nothing is downloaded.
 */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORTS = { postgres: 55450, mysql: 55451, sqlserver: 55452 };
/** The name in the certificate. It leads nowhere, the tests connect to 127.0.0.1. */
const NAME = "db.askvault.test";
const PASSWORD = "Made-up-for-tests-1";

const folder = mkdtempSync(join(tmpdir(), "askvault-databases-"));
const stops = [];
const only = process.argv.slice(2).filter((a) => !a.startsWith("-") && !a.includes("/"));
const wanted = (name) => !only.length || only.includes(name);
const quiet = (command, args) => spawnSync(command, args, { encoding: "utf8" });

const docker = quiet("docker", ["version"]).status === 0;
const image = (...names) => (docker ? names.find((name) => quiet("docker", ["image", "inspect", name]).status === 0) : undefined);

function container(name, args) {
  const full = `askvault-test-${name}-${process.pid}`;
  execFileSync("docker", ["run", "-d", "--rm", "--pull", "never", "--name", full, ...args], { stdio: ["ignore", "ignore", "inherit"] });
  stops.push(() => quiet("docker", ["rm", "-f", "-v", full]));
  return full;
}

async function until(what, ready) {
  for (let i = 0; i < 240; i++) {
    if (await ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${what} didn't start.`);
}

const taken = (port) =>
  new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1", () => (socket.destroy(), resolve(true)));
    socket.on("error", () => resolve(false));
  });

const [cert, key] = [join(folder, "cert.pem"), join(folder, "key.pem")];
const pem = (path) => readFileSync(path, "utf8");

async function startPostgres() {
  const name = image("postgres:17", "postgres:17-alpine");
  if (!name) return;
  const withKeys = 'echo "$CERT" > /tmp/c.pem; echo "$KEY" > /tmp/k.pem; chown postgres /tmp/c.pem /tmp/k.pem; chmod 600 /tmp/k.pem; exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/c.pem -c ssl_key_file=/tmp/k.pem -c log_statement=all';
  const id = container("postgres", ["-p", `127.0.0.1:${PORTS.postgres}:5432`, "-e", `POSTGRES_PASSWORD=${PASSWORD}`, "-e", `CERT=${pem(cert)}`, "-e", `KEY=${pem(key)}`, "--entrypoint", "sh", name, "-c", withKeys]);
  const sql = (text) => quiet("docker", ["exec", "-e", `PGPASSWORD=${PASSWORD}`, id, "psql", "-h", "127.0.0.1", "-U", "postgres", "-c", text]).status === 0;
  await until("Postgres", () => sql("SELECT 1"));
  for (const database of ["first", "second", "hostile", "accounts", "sign_in"]) sql(`CREATE DATABASE ${database}`);
  return { TEST_POSTGRES_PORT: String(PORTS.postgres), TEST_POSTGRES_CONTAINER: id };
}

async function startMysql() {
  const program = ["/opt/homebrew/opt/mysql@8.0/bin/mysqld", "/opt/homebrew/opt/mysql/bin/mysqld", "/usr/sbin/mysqld"].find(existsSync);
  const setUp = [...["first", "second", "hostile"].map((d) => `CREATE DATABASE ${d};`), `CREATE USER 'askvault'@'%' IDENTIFIED BY '${PASSWORD}';`, "GRANT ALL ON *.* TO 'askvault'@'%';"].join(" ");
  if (program) {
    const data = join(folder, "mysql");
    mkdirSync(data);
    execFileSync(program, ["--no-defaults", "--initialize-insecure", `--datadir=${data}`], { stdio: "ignore" });
    const args = ["--no-defaults", `--datadir=${data}`, `--port=${PORTS.mysql}`, "--bind-address=127.0.0.1", `--socket=${join(folder, "m.sock")}`, "--mysqlx=OFF", `--ssl-cert=${cert}`, `--ssl-key=${key}`, `--init-file=${join(folder, "init.sql")}`];
    execFileSync("sh", ["-c", 'printf "%s\\n" "$0" | sed "s/; /;\\n/g" > "$1"', setUp, join(folder, "init.sql")]);
    const server = spawn(program, args, { stdio: "ignore" });
    stops.push(() => new Promise((resolve) => (server.exitCode === null ? server.once("exit", resolve) && server.kill() : resolve())));
  } else {
    const name = image("mysql:8.0.40", "mysql:8", "mysql:8.4");
    if (!name) return;
    const id = container("mysql", ["-p", `127.0.0.1:${PORTS.mysql}:3306`, "-e", `MYSQL_ROOT_PASSWORD=${PASSWORD}`, name]);
    await until("MySQL", () => quiet("docker", ["exec", id, "mysql", "-h", "127.0.0.1", "-uroot", `-p${PASSWORD}`, "-e", setUp]).status === 0);
    return { TEST_MYSQL_PORT: String(PORTS.mysql), TEST_MYSQL_OWN_CERTIFICATE: "1" };
  }
  await until("MySQL", () => taken(PORTS.mysql));
  return { TEST_MYSQL_PORT: String(PORTS.mysql) };
}

async function startSqlServer() {
  const name = image("mcr.microsoft.com/mssql/server:2022-latest", "mcr.microsoft.com/mssql/server:2019-latest", "mcr.microsoft.com/azure-sql-edge:latest");
  if (!name) return;
  const id = container("sqlserver", ["-p", `127.0.0.1:${PORTS.sqlserver}:1433`, "-e", "ACCEPT_EULA=Y", "-e", `MSSQL_SA_PASSWORD=${PASSWORD}`, name]);
  await until("SQL Server", () => quiet("docker", ["logs", id]).stdout.includes("SQL Server is now ready for client connections"));
  return { TEST_SQLSERVER_PORT: String(PORTS.sqlserver) };
}

let status = 1;
const stopAll = async () => {
  for (const stop of stops.splice(0)) await stop();
  rmSync(folder, { recursive: true, force: true });
};
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void stopAll().then(() => process.exit(1)));

try {
  for (const [name, port] of Object.entries(PORTS)) if (wanted(name) && (await taken(port))) throw new Error(`Port ${port} is in use, and ${name} needs it.`);
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${NAME}`, "-addext", `subjectAltName=DNS:${NAME}`, "-keyout", key, "-out", cert], { stdio: "ignore" });
  const starts = { postgres: startPostgres, mysql: startMysql, sqlserver: startSqlServer };
  const found = await Promise.all(Object.entries(starts).map(async ([name, start]) => [name, wanted(name) ? await start() : undefined]));
  for (const [name, env] of found) console.log(env ? `${name}: started` : `${name}: left out`);
  const env = { ...process.env, ...Object.assign({}, ...found.map(([, e]) => e ?? {})), TEST_PASSWORD: PASSWORD, TEST_NAME: NAME, TEST_CA: cert, TEST_KEY: key };
  const files = process.argv.slice(2).filter((a) => a.includes("/"));
  status = spawnSync("npx", ["vitest", "run", "--config", "vitest.databases.config.ts", "--maxWorkers=3", ...files], { stdio: "inherit", env }).status ?? 1;
} finally {
  await stopAll();
}
process.exit(status);

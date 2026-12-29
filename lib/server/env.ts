/** The server's settings. Names what is missing, and never repeats a value. */

export interface ServerEnv {
  accountsUrl: string;
  googleId: string;
  googleSecret: string;
  /** Everything that is sealed for a person hangs on this one. */
  master: string;
  /** Where the site is, without a slash at the end. Changes are accepted only from there. */
  appUrl: string;
  signUps: boolean;
  /** Who may see how many people use the site. In lower case. */
  owner: string | null;
  /** On one's own computer: databases on the same computer are fine, without encryption. */
  local: boolean;
  openrouter: string;
}

const NEEDED = ["ACCOUNTS_DATABASE_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "MASTER_SECRET"] as const;
const SHORTEST_SECRET = 32;
export const OPENROUTER = "https://openrouter.ai";
const THIS_COMPUTER = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export function readEnv(from: NodeJS.ProcessEnv = process.env): { env: ServerEnv | null; missing: string[] } {
  const value = (name: string) => from[name]?.trim() ?? "";
  const missing: string[] = NEEDED.filter((name) => value(name).length < (name === "MASTER_SECRET" ? SHORTEST_SECRET : 1));

  const production = value("VERCEL_PROJECT_PRODUCTION_URL");
  const appUrl = originOf(value("APP_URL") || (production && `https://${production}`) || "http://localhost:3000");
  if (!appUrl) missing.push("APP_URL");
  if (missing.length || !appUrl) return { env: null, missing };

  const local = value("TRY_LOCALLY") === "1" && !value("VERCEL") && THIS_COMPUTER.test(appUrl);
  const standIn = value("OPENROUTER_URL");
  return {
    env: {
      accountsUrl: value("ACCOUNTS_DATABASE_URL"),
      googleId: value("GOOGLE_CLIENT_ID"),
      googleSecret: value("GOOGLE_CLIENT_SECRET"),
      master: value("MASTER_SECRET"),
      appUrl,
      signUps: value("SIGN_UPS").toLowerCase() !== "closed",
      owner: value("OWNER_EMAIL").toLowerCase() || null,
      local,
      openrouter: local && THIS_COMPUTER.test(standIn) ? standIn : OPENROUTER,
    },
    missing,
  };
}

/** Null for what isn't an address, and for one without encryption that isn't this computer. */
function originOf(address: string): string | null {
  try {
    const { origin } = new URL(address);
    return origin.startsWith("https://") || THIS_COMPUTER.test(origin) ? origin : null;
  } catch {
    return null;
  }
}

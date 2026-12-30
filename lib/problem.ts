/** Tells what askvault's own server says apart from what it only passes on from OpenRouter. */

import type { Problem } from "./api";
import { ServerProblem } from "./remote";

const CODES: Record<Problem["code"], true> = {
  "signed-out": true, "someone-else": true, "other-lock": true, "no-database": true, "no-key": true, database: true, refused: true, "too-large": true, "too-often": true, "not-set-up": true, failed: true,
};

/** The server's own problem in the body of an answer, or null. OpenRouter puts its errors below "error". */
export function problemIn(body: unknown): Problem | null {
  const { code, message } = (body ?? {}) as Partial<Problem>;
  return typeof code === "string" && Object.hasOwn(CODES, code) && typeof message === "string" ? { code, message } : null;
}

/** The same in an error, whoever threw it. */
export function serverProblem(err: unknown): Pick<ServerProblem, "code" | "message"> | null {
  if (err instanceof ServerProblem) return err;
  const { responseBody, cause } = (err ?? {}) as { responseBody?: unknown; cause?: unknown };
  if (cause instanceof ServerProblem) return cause;
  if (typeof responseBody !== "string") return null;
  try {
    return problemIn(JSON.parse(responseBody));
  } catch {
    return null;
  }
}

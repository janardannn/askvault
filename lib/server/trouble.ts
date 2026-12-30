/** What goes wrong, in words a person may read. Everything else is only ever called "failed". */

import type { Problem } from "@/lib/api";

const STATUS: Record<Problem["code"], number> = {
  refused: 400,
  "signed-out": 401,
  "someone-else": 403,
  "other-lock": 403,
  // 409 means a clash between two saves, so nothing else uses it
  "no-key": 412,
  "no-database": 412,
  "too-large": 413,
  "too-often": 429,
  failed: 500,
  "not-set-up": 503,
  database: 503,
};

export class Trouble extends Error {
  constructor(
    readonly code: Problem["code"],
    message: string,
    readonly status = STATUS[code],
  ) {
    super(message);
    this.name = "Trouble";
  }
}

/** The person can put it right. */
export class Refused extends Trouble {
  constructor(message: string, status?: number) {
    super("refused", message, status);
    this.name = "Refused";
  }
}

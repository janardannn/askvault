"use client";

import { Analytics } from "@vercel/analytics/next";

/** Counts visits to the pages, for whoever runs askvault. Nothing that is typed or read goes there, and no address with something behind the question mark. */
export function Visits() {
  return <Analytics beforeSend={(event) => ({ ...event, url: event.url.replace(/[?#].*$/, "") })} />;
}

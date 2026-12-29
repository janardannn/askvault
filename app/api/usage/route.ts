/** How many people use the site, for the one who runs it. For everyone else there is nothing here. */

import { isOwner } from "@/lib/server/me";
import { askingOf, checkOrigin, json, nothingHere, openRoute, server, Trouble } from "@/lib/server/request";

export const GET = openRoute(async (request) => {
  try {
    const own = server();
    checkOrigin(request, own.env);
    if (!own.env.owner || !isOwner(await askingOf(request, own), own.env)) throw nothingHere();
    return json(await own.accounts.usage());
  } catch (err) {
    // signed out, or not set up: the same as an address that doesn't exist
    throw err instanceof Trouble ? nothingHere() : err;
  }
});

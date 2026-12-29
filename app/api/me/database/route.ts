/** Connects a person's database, moves everything to another one, or lets go of it. */

import { z } from "zod";
import { chooseDatabase, meNow } from "@/lib/server/me";
import { json, jsonOf, route } from "@/lib/server/request";

export const maxDuration = 300;

const choice = z.object({ address: z.string().max(4_000), erase: z.boolean().optional(), move: z.boolean().optional() });

export const PUT = route(async (request, asking, server) => chooseDatabase(request, await jsonOf(request, choice), asking, server));

/** Nothing in it changes. */
export const DELETE = route(async (_request, asking, server) => {
  await server.accounts.setDatabase(asking.userId, null);
  return json(await meNow(asking, server));
});

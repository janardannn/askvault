/** Who is signed in and what is connected, and the end of an account. */

import { z } from "zod";
import { meOf, notSetUp, signedOut } from "@/lib/server/me";
import { askingOf, json, jsonOf, openRoute, route, server, Trouble } from "@/lib/server/request";

export const maxDuration = 60;

/** Answers without a session too, and before the site is set up, because the page asks this first. */
export const GET = openRoute(async (request) => {
  try {
    const own = server();
    const asking = await askingOf(request, own).catch((err) => {
      if (err instanceof Trouble && err.code === "signed-out") return null;
      throw err;
    });
    return json(meOf(asking, own.env));
  } catch (err) {
    if (err instanceof Trouble && err.code === "not-set-up") return json(notSetUp());
    throw err;
  }
});

const ending = z.object({ /** Their database as well. */ empty: z.boolean() });

export const DELETE = route(async (request, { userId, keeper }, { env, accounts, storeOf }) => {
  const { empty } = await jsonOf(request, ending);
  // first, because nobody could open it afterwards. If it fails, the account stays and they can try again
  if (empty && keeper.database) {
    const store = await storeOf(keeper);
    if ((await store.holds()) === "yours") await store.wipe();
  }
  await accounts.remove(userId);
  return signedOut(env);
});

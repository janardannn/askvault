/** The person's OpenRouter key: does it work, a new one, or none. It never goes back to the browser. */

import { z } from "zod";
import type { KeyCheck } from "@/lib/api";
import { countAttempt, meNow } from "@/lib/server/me";
import { checkKey, KEY } from "@/lib/server/openrouter";
import { json, jsonOf, Refused, route, Trouble } from "@/lib/server/request";

export const GET = route(async (_request, { keeper }, { env }) => {
  if (!keeper.key) throw new Trouble("no-key", "Connect OpenRouter or add a key first.");
  const { ok, rejected, summary } = await checkKey(env, keeper.key.value);
  return json({ ok, rejected, summary } satisfies KeyCheck);
});

const wish = z.object({ key: z.string().max(1_000) });

export const PUT = route(async (request, asking, server) => {
  const value = (await jsonOf(request, wish)).key.trim();
  if (!KEY.test(value)) throw new Refused("This doesn't look like a key from OpenRouter. One starts with sk-or-.");
  await countAttempt(server, asking, "key");
  const { ok, summary, expiresAt } = await checkKey(server.env, value);
  if (!ok) throw new Refused(summary);
  await server.accounts.setKey(asking.userId, { value, connected: false, expiresAt });
  return json(await meNow(asking, server));
});

export const DELETE = route(async (_request, asking, server) => {
  await server.accounts.setKey(asking.userId, null);
  return json(await meNow(asking, server));
});

/** Back from OpenRouter's page, with a code that is worth a key. */

import { finishConnecting } from "@/lib/server/openrouter";
import { askingOf, openRoute, server } from "@/lib/server/request";

export const GET = openRoute(async (request) => {
  const own = server();
  return finishConnecting(request, own, await askingOf(request, own).catch(() => null));
});

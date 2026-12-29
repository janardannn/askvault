/** "Connect OpenRouter": the browser goes here, and from here to OpenRouter's page. */

import { startConnecting } from "@/lib/server/openrouter";
import { askingOf, checkOrigin, openRoute, server, Trouble } from "@/lib/server/request";

export const GET = openRoute(async (request) => {
  const own = server();
  checkOrigin(request, own.env);
  try {
    const { userId } = await askingOf(request, own);
    return startConnecting(own.env, userId);
  } catch (err) {
    if (err instanceof Trouble && err.code === "signed-out") return new Response(null, { status: 302, headers: { location: `${own.env.appUrl}/?problem=connect` } });
    throw err;
  }
});

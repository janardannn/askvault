/** What OpenRouter's public list says about the companies that run one model. */

import { model } from "@/lib/server/openrouter";
import { openRoute, openRouterAddress } from "@/lib/server/request";

export const GET = openRoute((request) => model(openRouterAddress(), new URL(request.url).pathname.replace(/^\/api\/models\//, "").replace(/%3A/gi, ":")));

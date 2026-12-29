/** OpenRouter's public list of models, so that the page itself talks only to askvault. */

import { models } from "@/lib/server/openrouter";
import { openRoute, openRouterAddress } from "@/lib/server/request";

export const dynamic = "force-dynamic";

export const GET = openRoute(() => models(openRouterAddress()));

/** Passes questions on to OpenRouter with the person's key, and the answers back as they come. Nothing of either is kept. */

import { asOpenRouter, passOn } from "@/lib/server/openrouter";
import { route } from "@/lib/server/request";

export const maxDuration = 300;

export const POST = route((request, { keeper }, { env }) => passOn(request, keeper, env), asOpenRouter, "openrouter");

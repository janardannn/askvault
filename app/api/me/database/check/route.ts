/** Tries the address of a database and says what is in it, without changing anything. */

import { z } from "zod";
import { checkDatabase } from "@/lib/server/me";
import { json, jsonOf, route } from "@/lib/server/request";

export const maxDuration = 120;

const wish = z.object({ address: z.string().max(4_000) });

export const POST = route(async (request, asking, server) => json(await checkDatabase((await jsonOf(request, wish)).address, asking, server)));

/** Packs of embeddings, which cost money once and are kept in the person's database. */

import { z } from "zod";
import { LARGEST_PACK } from "@/lib/api";
import { framed, idShape, kindOfModel, modelShape } from "@/lib/server/items";
import { bodyOf, bytesOf, check, jsonOf, paramsOf, Refused, route, Trouble } from "@/lib/server/request";

export const maxDuration = 300;

const kindOf = (request: Request) => kindOfModel(check(paramsOf(request).get("model"), modelShape));
const done = () => new Response(null, { status: 204 });

export const GET = route(async (request, { keeper }, { storeOf }) => {
  const kind = kindOf(request);
  const store = await storeOf(keeper);
  return bytesOf(request, async function* () {
    for await (const { id, body } of store.each([kind])) if (body) yield framed(id, body);
  });
});

export const PUT = route(async (request, { keeper }, { storeOf }) => {
  const [kind, pack] = [kindOf(request), check(paramsOf(request).get("pack"), idShape)];
  const body = await bodyOf(request);
  if (!body.length) throw new Refused("There is nothing in this pack.");
  if (body.length > LARGEST_PACK) throw new Trouble("too-large", "This is too large to save.");
  await (await storeOf(keeper)).add(kind, pack, body);
  return done();
});

const MOST_AT_ONCE = 500; // some databases take no more values in one question
const wish = z.strictObject({ packs: z.array(idShape).max(100_000).optional() });

export const DELETE = route(async (request, { keeper }, { storeOf }) => {
  const kind = kindOf(request);
  const { packs } = await jsonOf(request, wish);
  const store = await storeOf(keeper);
  if (!packs) await store.drop(kind);
  else for (let i = 0; i < packs.length; i += MOST_AT_ONCE) await store.drop(kind, packs.slice(i, i + MOST_AT_ONCE));
  return done();
});

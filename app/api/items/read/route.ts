/** Some items, by their ids. */

import { z } from "zod";
import { MOST_READ } from "@/lib/api";
import { checkPage, idShape, itemLine, kindShape } from "@/lib/server/items";
import { jsonOf, lines, route } from "@/lib/server/request";

export const maxDuration = 300;

const wish = z.object({ items: z.array(z.object({ kind: kindShape, id: idShape })).max(MOST_READ) });

export const POST = route(async (request, { keeper }, { storeOf }) => {
  const { items } = await jsonOf(request, wish);
  const kinds = [...new Set(items.map((item) => item.kind))];
  checkPage(request, kinds);
  const store = await storeOf(keeper);
  return lines(request, async function* () {
    for (const kind of kinds) for await (const row of store.each([kind], [...new Set(items.filter((item) => item.kind === kind).map((item) => item.id))])) yield itemLine(row);
  });
});

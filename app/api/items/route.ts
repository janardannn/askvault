/** Chats, reports, settings and all else that is saved in the person's database. */

import { z } from "zod";
import type { ItemClash, ItemList } from "@/lib/api";
import { bytesOfItem, checkLock, checkPage, itemLine, kindShape, saveShape, versionOf } from "@/lib/server/items";
import { check, json, jsonOf, lines, paramsOf, route } from "@/lib/server/request";

export const maxDuration = 300;

const kindsShape = z.array(kindShape).min(1).max(20);

export const GET = route(async (request, { keeper }, { storeOf }) => {
  const params = paramsOf(request);
  const kinds = [...new Set(check(params.get("kinds")?.split(","), kindsShape))];
  if (params.get("only") !== "versions") checkPage(request, kinds);
  const store = await storeOf(keeper);
  const versions = await store.versions(kinds);
  const list: ItemList = { versions: versions.map(versionOf), now: Date.now() };
  if (params.get("only") === "versions") return json(list);

  const there = new Set(versions.filter((v) => !v.gone).map((v) => `${v.kind}/${v.id}`));
  return lines(request, async function* () {
    yield JSON.stringify(list);
    // one that was deleted a moment ago is sent as well, or the page would think that something is missing
    for await (const row of store.each(kinds)) if (!row.gone || there.has(`${row.kind}/${row.id}`)) yield itemLine(row);
  });
});

export const PUT = route(async (request, { keeper }, { storeOf }) => {
  const { kind, id, base, data, token, lock } = await jsonOf(request, saveShape);
  const body = data === null ? null : bytesOfItem(data);
  const store = await storeOf(keeper);
  await checkLock(store, lock);
  const saved = await store.save({ kind, id, base, body, token });
  if (saved.ok) return json(versionOf({ kind, id, version: saved.version, at: saved.at, gone: body === null }));
  if (!saved.now) return json({ now: null } satisfies ItemClash, 409);
  checkPage(request, [kind]);
  const { now } = saved;
  return lines(request, async function* () {
    yield `{"now":${itemLine(now)}}`;
  }, 409);
});

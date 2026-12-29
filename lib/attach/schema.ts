/** Checks attached pieces that come back from a file, a folder or a database. */

import { z } from "zod";
import { isFingerprint } from "../fingerprint";

const text = z.string();
/** Lines, pages, notes and tokens. */
const count = z.number().int().min(0);
const page = count.max(100_000);
const piece = { title: text, tokens: z.number().min(0), token: text.optional(), cut: text.optional() };
const filters = z.looseObject({
  folder: text.optional(),
  tags: z.array(text).optional(),
  after: text.optional(),
  before: text.optional(),
  paths: z.array(text).optional(),
  get oneOf() {
    return z.array(filters).optional();
  },
});

/** What stands for a text or a picture that isn't here. */
const was = text.refine(isFingerprint).optional();

/** The only kind of picture address askvault makes. Anything else could load something from the internet. */
export const PICTURE_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export const attachedSchema = z.discriminatedUnion("kind", [
  z.looseObject({
    ...piece,
    kind: z.literal("note"),
    path: text,
    text,
    heading: text.optional(),
    block: text.optional(),
    startLine: count.optional(),
    endLine: count.optional(),
    page: page.optional(),
    pages: page.optional(),
    modifiedAt: text.optional(),
    via: text.optional(),
    more: z.boolean().optional(),
    was,
  }),
  z.looseObject({ ...piece, kind: z.literal("group"), notes: count, filters }),
  z.looseObject({ ...piece, kind: z.enum(["chat", "report"]), id: text, text, paths: z.array(text).optional() }),
  z.looseObject({ ...piece, kind: z.literal("document"), text, path: text.optional(), pages: page.optional(), via: text.optional(), was }),
  z.looseObject({
    ...piece,
    kind: z.literal("picture"),
    url: text.regex(PICTURE_URL).optional(),
    width: z.number(),
    height: z.number(),
    path: text.optional(),
    page: page.optional(),
    via: text.optional(),
    source: was,
    was,
  }).refine((p) => p.url !== undefined || p.was !== undefined),
]);

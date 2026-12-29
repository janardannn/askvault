/** The five read-only tools the assistant gets, and the limits it can't get around. */

import { tool, type ToolExecutionOptions } from "ai";
import { z } from "zod";
import { EngineError } from "./errors";
import { dayOf, fold, folderOf } from "./filters";
import { Patience } from "./first-reading";
import type { Engine, ExactResult, Filters, NoteList, NotePage, RelatedNote, SectionHit } from "./protocol";

const EXACT_SHOWN = 40;
const LINKED_SHOWN = 10;

export const filterInputs = {
  folder: z.string().optional().describe("Only this folder and everything below it, e.g. 'Work/Clients'."),
  tags: z.array(z.string()).optional().describe("Only notes that have all of these tags."),
  after: z.string().optional().describe("Only notes dated on or after this day, YYYY-MM-DD."),
  before: z.string().optional().describe("Only notes dated on or before this day, YYYY-MM-DD."),
};

/**
 * `matches` is how many sections a search returns unless the model asks for
 * another number. The notes from `getLinked` can be read whatever the limits say.
 */
export function vaultTools(engine: Engine, getFilters: () => Filters, matches = 8, getLinked: () => string[] = () => [], patience = new Patience(engine)) {
  const most = matches * 2.5;
  /** Runs a tool inside the user's limits, or answers `none` when nothing can match both. */
  const within = <T>(call: ToolExecutionOptions, asked: Filters, none: T, work: (filters: Filters) => Promise<T>): Promise<T> =>
    patience.run(call, async () => {
      const filters = narrow(getFilters(), asked); // as they are now, since they can change during a wait
      return filters ? work(filters) : none;
    });
  /** The note a path means, once it is known to be inside the user's limits. Nothing else is said about one that isn't. */
  const permitted = async (path: string): Promise<{ real: string; allowed: Set<string> | null }> => {
    const allowed = await allowedPaths(engine, getFilters(), getLinked());
    if (!allowed || allowed.has(path)) return { real: path, allowed };
    const real = await engine.readNote(path).then((n) => n.path, () => null);
    if (!real || !allowed.has(real)) throw outside(path);
    return { real, allowed };
  };

  return {
    search_notes: tool({
      description:
        "Find the sections that best match a question or some keywords, best first. Matches words and, when the user has turned it on, meaning. Returns each section's path, heading, lines and text.",
      inputSchema: z.object({
        query: z.string().describe("What to look for, in a few specific words."),
        ...filterInputs,
        limit: z.number().optional().describe(`How many sections, at most ${most}. Default ${matches}.`),
      }),
      execute: ({ query, limit, ...asked }, call): Promise<SectionHit[]> =>
        within(call, asked, [], (filters) => engine.search(query, { filters, limit: clamp(limit, matches, most), rerank: true })),
      toModelOutput: patience.tell,
    }),
    find_exact: tool({
      description: `Find every place some exact text appears, ignoring case. The totals are complete; the first ${EXACT_SHOWN} lines are listed. Use it to count, or to find every mention.`,
      inputSchema: z.object({ text: z.string().describe("The exact text, usually a name or a short phrase."), ...filterInputs }),
      execute: ({ text, ...asked }, call): Promise<ExactResult> =>
        within(call, asked, { matches: 0, notes: 0, hits: [] }, async (filters) => {
          const found = await engine.findExact(text, filters);
          return { ...found, hits: found.hits.slice(0, EXACT_SHOWN) };
        }),
      toModelOutput: patience.tell,
    }),
    list_notes: tool({
      description:
        "List notes with title, date, last edit, size and tags, plus the true total. Use it for what is in a folder or tag, for a period, and for the newest or largest notes.",
      inputSchema: z.object({
        ...filterInputs,
        sort: z
          .enum(["date", "modified", "size", "path"])
          .optional()
          .describe("Newest or largest first; path is A to Z. 'date' is the note's own date, 'modified' its last edit."),
        limit: z.number().optional().describe("At most 100. Default 30."),
        offset: z.number().optional().describe("How many to skip, to see the next ones."),
      }),
      execute: ({ sort, limit, offset, ...asked }, call): Promise<NoteList> =>
        within(call, asked, { total: 0, notes: [] }, (filters) =>
          engine.listNotes({ ...filters, sort, offset, limit: clamp(limit, 30, 100) }),
        ),
      toModelOutput: patience.tell,
    }),
    read_note: tool({
      description: "Read a note, or one heading in it. Long notes come in pages; ask for the next page when you need it.",
      inputSchema: z.object({
        path: z.string().describe("The path exactly as another tool returned it."),
        heading: z.string().optional().describe("Read only this heading and what is below it."),
        page: z.number().optional().describe("Which page, starting at 1."),
      }),
      execute: async ({ path, heading, page }, call): Promise<NotePage> => {
        const read = async () => engine.readNote((await permitted(path)).real, { heading, page });
        if (!(await patience.isOver())) {
          // it comes from the folder itself, so with the right path there is nothing to wait for
          const now = await read().catch(() => null);
          if (now?.path === path) return now;
        }
        return patience.run(call, read);
      },
    }),
    related_notes: tool({
      description: "Notes this one links to, notes that link to it, and similar notes.",
      inputSchema: z.object({ path: z.string().describe("The path exactly as another tool returned it.") }),
      execute: ({ path }, call): Promise<RelatedNote[]> =>
        patience.run(call, async () => {
          const { real, allowed } = await permitted(path);
          if (!allowed) return engine.related(real, 15);
          return (await engine.related(real, 50)).filter((n) => allowed.has(n.path)).slice(0, 15);
        }),
      toModelOutput: patience.tell,
    }),
  };
}

const clamp = (n: number | undefined, usual: number, most: number) => Math.min(most, Math.max(1, Math.floor(n ?? usual)));

const outside = (path: string) =>
  new EngineError(`There is no note "${path}" among those the user limited this chat to. Tell them if they need it.`);

/** The user's limits and the model's own, both at once. Null when no note could match. */
export function narrow(user: Filters, asked: Filters): Filters | null {
  const [mine, theirs] = [folderOf(user), folderOf({ folder: asked.folder?.trim() })]; // models add stray spaces
  const inside = (a: string, b: string) => fold(a) === fold(b) || fold(a).startsWith(fold(b) + "/");
  let folder = mine || theirs;
  if (mine && theirs) {
    if (inside(theirs, mine)) folder = theirs;
    else if (!inside(mine, theirs)) return null;
  }
  // compared as full days: as text, "2024-03" would come before a limit in early March
  const days = (edge: "after" | "before") => [user, asked].flatMap((f) => dayOf(f, edge) ?? []).sort();
  return {
    folder,
    tags: [...(user.tags ?? []), ...(asked.tags ?? [])],
    after: days("after").at(-1),
    before: days("before")[0],
    // the model has no say in these
    ...(user.paths && { paths: user.paths }),
    ...(user.oneOf && { oneOf: user.oneOf }),
  };
}

/** The user's limits in words, or "" when there are none. */
export function describeLimits(f: Filters): string {
  return [
    folderOf(f) && `in the folder "${folderOf(f)}"`,
    f.tags?.length && `tagged ${f.tags.map((t) => "#" + t.replace(/^#/, "")).join(" and ")}`,
    f.after?.trim() && `dated ${f.after} or later`,
    f.before?.trim() && `dated ${f.before} or earlier`,
    (f.paths || f.oneOf) && `among what they linked: ${shortList(linkedIn(f))}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Notes by path, and folders, tags and periods in words. */
function linkedIn({ paths = [], oneOf = [] }: Filters): string[] {
  const groups = oneOf.flatMap((group) => {
    const { paths, ...rest } = group;
    if (paths && !describeLimits(rest)) return linkedIn({ paths });
    return `notes ${describeLimits(group)}`.trim();
  });
  return [...paths.map((p) => `"${p}"`), ...groups];
}

function shortList(names: string[]): string {
  const more = names.length - LINKED_SHOWN;
  return [...names.slice(0, LINKED_SHOWN), ...(more > 0 ? [`and ${more} more`] : [])].join("; ") || "no notes";
}

/** Every path inside the user's limits and the ones they linked, or null when anything goes. */
async function allowedPaths(engine: Engine, limits: Filters, linked: string[]): Promise<Set<string> | null> {
  if (!describeLimits(limits)) return null;
  const paths = new Set(linked);
  // by position, since a note added meanwhile makes one come up twice
  for (let offset = 0; ; offset += 100) {
    const { total, notes } = await engine.listNotes({ ...limits, sort: "path", limit: 100, offset });
    for (const n of notes) paths.add(n.path);
    if (offset + 100 >= total) return paths;
  }
}

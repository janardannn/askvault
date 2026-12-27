/** Finds mentions of real notes in text, so only true notes become links. */

export interface NoteIndex {
  vault: string;
  /** Lower-cased path or unique file name to the real path. */
  byName: Map<string, string>;
  longest: number;
}

export interface Mention {
  start: number;
  end: number;
  path: string;
  label: string;
  line?: number;
  heading?: string;
}

export function buildNoteIndex(vault: string, paths: string[]): NoteIndex {
  const byName = new Map<string, string>();
  const shared = new Set<string>();
  let longest = 0;
  for (const path of paths) {
    longest = Math.max(longest, path.length);
    const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
    if (byName.has(base)) shared.add(base);
    else byName.set(base, path);
  }
  for (const base of shared) byName.delete(base);
  // full paths last, so a note at the top of the vault beats a namesake deeper down
  for (const path of paths) byName.set(path.toLowerCase(), path);
  return { vault, byName, longest };
}

export function resolveNote(name: string, idx: NoteIndex | null): string | null {
  const key = name.trim().replace(/^\/+/, "").toLowerCase();
  return idx?.byName.get(key) ?? idx?.byName.get(`${key}.md`) ?? null;
}

const WIKILINK = /\[\[([^\]|#\n]+)(?:#([^\]|\n]+))?(?:\|([^\]\n]+))?\]\]/g;
const EXTENSION = /\.md(?![\p{L}\p{N}_])(?:#L|:)?(\d+)?/giu;
// what can't come right before a note's name: "log.md" is not in "blog.md"
const GLUED = /[\p{L}\p{N}_\-/.]/u;

/**
 * Looks back from each ".md" for the longest real path that ends there. The
 * work depends on the length of the text, not on how many notes there are.
 */
export function findMentions(text: string, idx: NoteIndex | null): Mention[] {
  if (!idx) return [];
  const out: Mention[] = [];

  if (text.includes("[["))
    for (const m of text.matchAll(WIKILINK)) {
      const path = resolveNote(m[1], idx);
      if (path)
        out.push({ start: m.index, end: m.index + m[0].length, path, label: m[3] ?? m[1], heading: m[2] });
    }

  let floor = 0;
  for (const m of text.matchAll(EXTENSION)) {
    const nameEnd = m.index + 3;
    if (out.some((w) => m.index >= w.start && m.index < w.end)) continue;
    for (let start = Math.max(floor, nameEnd - idx.longest); start < m.index; start++) {
      if (start > 0 && GLUED.test(text[start - 1])) continue;
      const path = idx.byName.get(text.slice(start, nameEnd).toLowerCase());
      if (!path) continue;
      const end = m[1] ? m.index + m[0].length : nameEnd;
      out.push({ start, end, path, label: text.slice(start, end), line: m[1] ? Number(m[1]) : undefined });
      floor = end;
      break;
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Opens the note in Obsidian. */
export function obsidianHref(vault: string, path: string): string {
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(path)}`;
}

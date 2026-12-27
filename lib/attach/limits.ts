/** How large a file can be, by what it is. */

const MB = 1024 * 1024;
const LIMITS = {
  picture: { most: 30, called: "Pictures" },
  pdf: { most: 100, called: "PDFs" },
  text: { most: 2, called: "Text files" },
} as const;

export type FileKind = keyof typeof LIMITS;

/** A sentence for the person when the file is too large, or null. */
export function tooLarge(bytes: number, name: string, kind: FileKind): string | null {
  const { most, called } = LIMITS[kind];
  return bytes > most * MB ? `"${name}" is too large. ${called} can be up to ${most} MB.` : null;
}

/** Findings that don't fit in one request are condensed in rounds, until they do. */

export interface Piece {
  numbers: number[]; // of the findings behind it
  text: string;
  tokens: number;
}

export const sizeOf = (pieces: Piece[]) => pieces.reduce((sum, p) => sum + p.tokens + 1, 0);

/**
 * Yields the groups of each round and takes back what each was condensed to.
 * Reports and their estimates both come from here, so they can't disagree about
 * what has to be sent. `fits` is false when the pieces no longer get shorter.
 */
export function* condense(pieces: Piece[], room: number): Generator<Piece[][], { pieces: Piece[]; fits: boolean }, Piece[]> {
  for (let size = sizeOf(pieces); size > room; ) {
    pieces = yield group(pieces, room);
    if (sizeOf(pieces) > size * 0.8) return { pieces, fits: false };
    size = sizeOf(pieces);
  }
  return { pieces, fits: true };
}

function group(pieces: Piece[], room: number): Piece[][] {
  const groups: Piece[][] = [];
  let size = Infinity;
  for (const piece of pieces) {
    if (size + piece.tokens + 1 > room) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1)!.push(piece);
    size += piece.tokens + 1;
  }
  return groups;
}

/** Small things that are saved for the person, such as settings and prompts, and what only this browser keeps. */

import { useSyncExternalStore } from "react";
import { desk, deskIfOpen, onDesk } from "./desk";

export interface Stored<T> {
  /** What is saved now, never an older copy held somewhere. */
  get: () => T;
  /** Throws while nothing is loaded, so that nothing is ever saved over what wasn't read. */
  set: (value: T) => void;
  subscribe: (cb: () => void) => () => void;
  /** What `get` gives while it isn't known what is saved, and on the server. Never what it gives when nothing is saved. */
  empty: T;
}

/** Puts together two changes that were made to `before` in two places. */
export type Merge<T> = (before: T, mine: T, theirs: T) => T;

type Fields = Record<string, unknown>;
const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isSame = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Keeps both changes, field by field and one level into records. Where both
 * changed the same thing, mine counts. `join` names records whose lists are put
 * together then, and `whole` the ones that make sense only as they are.
 */
export function byField<T>({ join = [], whole = [] }: { join?: (keyof T)[]; whole?: (keyof T)[] } = {}): Merge<T> {
  const merge = (before: Fields, mine: Fields, theirs: Fields, both: (key: string, mine: unknown, theirs: unknown, before: unknown) => unknown): Fields =>
    Object.fromEntries(
      [...new Set([...Object.keys(theirs), ...Object.keys(mine)])].flatMap((key) => {
        const [b, m, t] = [before[key], mine[key], theirs[key]];
        const value = isSame(m, b) ? t : isSame(t, b) ? m : both(key, m, t, b);
        return value === undefined ? [] : [[key, value]];
      }),
    );
  return (before, mine, theirs) => {
    if (!isRecord(mine) || !isRecord(theirs)) return mine;
    return merge(isRecord(before) ? before : {}, mine, theirs, (key, m, t, b) => {
      if (!isRecord(m) || !isRecord(t) || whole.includes(key as keyof T)) return m;
      const lists = join.includes(key as keyof T);
      return merge(isRecord(b) ? b : {}, m, t, (_, m, t) => (lists && Array.isArray(m) && Array.isArray(t) ? [...new Set([...t, ...m])] : m));
    }) as T;
  };
}

/** Kept in the person's database. `parse` gets whatever was saved, or null, and has to make sense of it. */
export function stored<T>(key: string, parse: (saved: unknown) => T, { merge = byField<T>(), empty = parse(null) }: { merge?: Merge<T>; empty?: T } = {}): Stored<T> {
  const none = parse(null);
  let last: { raw: unknown; value: T } = { raw: null, value: none };
  const raw = () => deskIfOpen()?.peek<unknown>("setting", key) ?? null;
  const read = (saved: unknown): T => {
    if (saved !== last.raw) last = { raw: saved, value: saved === null ? none : parse(saved) };
    return last.value;
  };

  return {
    empty,
    get() {
      const held = raw();
      return held ? read(held.value) : empty;
    },
    set(value) {
      const held = raw();
      if (!held) throw new Error(deskIfOpen() ? "This is damaged and can't be read, so it can't be changed." : "Your settings aren't loaded, so they can't be changed now.");
      const before = read(held.value);
      if (held.value !== null && isSame(value, before)) return;
      // anything but what was there when this was set is somebody else's change
      desk()
        .change<unknown>("setting", key, (now) => (now === undefined || now === held.value ? value : merge(before, value, parse(now))))
        .catch(() => {});
    },
    subscribe(cb) {
      let off = () => {};
      const follow = () => {
        off();
        off = deskIfOpen()?.onChange((kind, id) => kind === "setting" && id === key && cb()) ?? (() => {});
      };
      follow();
      const offDesk = onDesk(() => (follow(), cb()));
      return () => {
        off();
        offDesk();
      };
    },
  };
}

/** Kept in this browser alone, in localStorage. For the look of the window and nothing else. */
export function kept<T>(key: string, parse: (saved: unknown) => T): Pick<Stored<T>, "get" | "set"> {
  return {
    get() {
      try {
        return parse(JSON.parse(localStorage.getItem(key) ?? "null"));
      } catch {
        return parse(null); // no storage here, or not something askvault wrote
      }
    },
    set(value) {
      localStorage.setItem(key, JSON.stringify(value));
    },
  };
}

export function useStored<T>({ subscribe, get, empty }: Stored<T>): T {
  return useSyncExternalStore(subscribe, get, () => empty);
}

/** How much one person has going at the same time. All who are on the same server share its memory, and what is sent or read can be large. */

import { Trouble } from "./trouble";

/** One tab needs about six. */
const MOST_AT_ONCE = 8;
const MOST_WAITING = 200;
/** No request lives this long, so a turn that nobody ended isn't lost for good. */
const OVER_AFTER = 330_000;

const lines = new Map<string, { going: number; waiting: (() => void)[] }>();

/** Waits until it is their turn. What comes back ends it. */
export async function turnOf(name: string): Promise<() => void> {
  const line = lines.get(name) ?? { going: 0, waiting: [] };
  lines.set(name, line);
  if (line.going < MOST_AT_ONCE) line.going++;
  else if (line.waiting.length < MOST_WAITING) await new Promise<void>((resolve) => line.waiting.push(resolve));
  else throw new Trouble("too-often", "That's a lot at the same time. Try again in a minute.");

  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    const next = line.waiting.shift();
    if (next) next(); // it takes over the turn
    else if (--line.going === 0) lines.delete(name);
  };
  const timer = setTimeout(end, OVER_AFTER);
  timer.unref();
  return end;
}

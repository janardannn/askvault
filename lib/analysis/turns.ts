const AT_ONCE = 4;

/** Works through a list a few at a time. After an error, what has started still finishes. */
export async function inTurns<T>(items: T[], work: (item: T, nth: number) => Promise<void>): Promise<void> {
  let next = 0;
  const errors: unknown[] = [];
  const worker = async () => {
    while (next < items.length && !errors.length) {
      const nth = next++;
      await work(items[nth], nth).catch((err) => errors.push(err));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  if (errors.length) throw errors[0];
}

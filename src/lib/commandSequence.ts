export type SequenceOutcome = { ok: true } | { ok: false; failedIndex: number; error: unknown };

export async function runSequence<T>(
  items: readonly T[],
  start: (item: T, index: number) => Promise<void>,
  onStart?: (index: number) => void,
): Promise<SequenceOutcome> {
  for (let index = 0; index < items.length; index += 1) {
    onStart?.(index);
    try {
      await start(items[index], index);
    } catch (error) {
      return { ok: false, failedIndex: index, error };
    }
  }
  return { ok: true };
}

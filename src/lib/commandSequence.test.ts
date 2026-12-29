import { describe, expect, it, vi } from "vitest";

import { runSequence } from "./commandSequence";

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("runSequence", () => {
  it("starts the next item only after the previous item resolves", async () => {
    const first = deferred();
    const second = deferred();
    const started: number[] = [];
    const start = vi.fn((_item: string, index: number) => {
      started.push(index);
      return index === 0 ? first.promise : second.promise;
    });

    const run = runSequence(["redis", "is"], start);
    await Promise.resolve();
    expect(started).toEqual([0]);
    expect(start).toHaveBeenCalledTimes(1);

    first.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([0, 1]);

    second.resolve();
    await expect(run).resolves.toEqual({ ok: true });
    expect(started).toEqual([0, 1]);
  });

  it("reports the failing index and stops later items", async () => {
    const failure = new Error("shell missing");
    const onStart = vi.fn();
    const start = vi.fn(async (_item: string, index: number) => {
      if (index === 1) {
        throw failure;
      }
    });

    const outcome = await runSequence(["a", "b", "c"], start, onStart);
    expect(outcome).toEqual({ ok: false, failedIndex: 1, error: failure });
    expect(start).toHaveBeenCalledTimes(2);
    expect(onStart.mock.calls).toEqual([[0], [1]]);
  });

  it("returns ok for an empty sequence", async () => {
    const start = vi.fn(async () => undefined);
    await expect(runSequence([], start)).resolves.toEqual({ ok: true });
    expect(start).not.toHaveBeenCalled();
  });
});

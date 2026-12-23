import { describe, expect, it, vi } from "vitest";

import { formatBytes, formatDateTime } from "./format";

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [1, "1 B"],
    [512.4, "512 B"],
    [1023, "1023 B"],
    [-1, "0 B"],
    [Number.NaN, "0 B"],
    [Number.POSITIVE_INFINITY, "0 B"],
    [1024, "1 KB"],
    [1536, "1.5 KB"],
    [10 * 1024, "10 KB"],
    [1024 * 1024, "1 MB"],
    [1024 * 1024 * 1.5, "1.5 MB"],
    [1024 * 1024 * 1024, "1 GB"],
    [1024 ** 4, "1 TB"],
    [1024 ** 5, "1024 TB"],
  ])("formats %s bytes as %s", (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });
});

describe("formatDateTime", () => {
  it("returns invalid dates unchanged", () => {
    expect(formatDateTime("not a date")).toBe("not a date");
    expect(formatDateTime("")).toBe("");
  });

  it("formats valid dates with short month and numeric time", () => {
    const localeSpy = vi
      .spyOn(Date.prototype, "toLocaleString")
      .mockReturnValue("Jan 2, 2026, 03:04 PM");
    expect(formatDateTime("2026-01-02T15:04:00.000Z")).toBe("Jan 2, 2026, 03:04 PM");
    expect(localeSpy).toHaveBeenCalledWith(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  });
});

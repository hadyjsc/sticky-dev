import { beforeEach, describe, expect, it, vi } from "vitest";

import { openExternalLink } from "./api";
import { BLOCKED_LINK_MESSAGE, isAllowedExternalUrl, openAllowedLink } from "./links";

vi.mock("./api", () => ({
  openExternalLink: vi.fn(),
}));

const openExternalLinkMock = vi.mocked(openExternalLink);

beforeEach(() => {
  openExternalLinkMock.mockReset();
});

describe("isAllowedExternalUrl", () => {
  it.each([
    "https://example.com/docs?q=1#top",
    "http://localhost:3000/path",
    "mailto:dev@example.com",
    "  https://example.com/trimmed  ",
    "HTTPS://EXAMPLE.COM/upper",
  ])("allows %s", (url) => {
    expect(isAllowedExternalUrl(url)).toBe(true);
  });

  it.each([
    "",
    "   ",
    "javascript:alert(1)",
    "file:///C:/Windows/System32/calc.exe",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "ftp://example.com/file",
    "ms-settings:privacy",
    "tel:+15551234567",
    "mailto:",
    "https://",
    "/relative/path",
    "local-file.html",
    "\\\\server\\share\\file.txt",
    `https://example.com/${"a".repeat(4100)}`,
  ])("blocks %s", (url) => {
    expect(isAllowedExternalUrl(url)).toBe(false);
  });
});

describe("openAllowedLink", () => {
  it("does not call the native opener for blocked links", async () => {
    for (const url of ["file:///C:/Windows/win.ini", "javascript:alert(1)", "ftp://example.com"]) {
      await expect(openAllowedLink(url)).resolves.toBe(BLOCKED_LINK_MESSAGE);
    }
    expect(openExternalLinkMock).not.toHaveBeenCalled();
  });

  it("trims allowed links before opening them", async () => {
    openExternalLinkMock.mockResolvedValue(undefined);
    await expect(openAllowedLink("  https://example.com/docs  ")).resolves.toBeNull();
    expect(openExternalLinkMock).toHaveBeenCalledTimes(1);
    expect(openExternalLinkMock).toHaveBeenCalledWith("https://example.com/docs");
  });

  it("returns opener error messages", async () => {
    openExternalLinkMock.mockRejectedValueOnce(new Error("No browser available"));
    await expect(openAllowedLink("https://example.com")).resolves.toBe("No browser available");

    openExternalLinkMock.mockRejectedValueOnce("Shell open failed");
    await expect(openAllowedLink("https://example.com")).resolves.toBe("Shell open failed");

    openExternalLinkMock.mockRejectedValueOnce(new Error(""));
    await expect(openAllowedLink("https://example.com")).resolves.toBe("Could not open the link.");

    openExternalLinkMock.mockRejectedValueOnce(null);
    await expect(openAllowedLink("https://example.com")).resolves.toBe("Could not open the link.");
  });
});

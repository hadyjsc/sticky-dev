import { describe, expect, it } from "vitest";

import { escapeHtml, firstLine, formatCount, stripMarkdown, titleOrFallback } from "./text";

describe("escapeHtml", () => {
  it("escapes HTML-sensitive characters and ampersands first", () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
    );
  });
});

describe("stripMarkdown", () => {
  it("removes markdown syntax and collapses whitespace", () => {
    const source = [
      "## Title",
      "",
      "- **bold** and _em_ with `code`",
      "- [link](https://example.com) ![image](image.png) ~~gone~~",
      "",
      "```js",
      "const hidden = true;",
      "```",
      "",
      "~~~",
      "tilde fence",
      "~~~",
      "",
      "> quoted line",
      "1. numbered",
    ].join("\n");
    expect(stripMarkdown(source)).toBe(
      "Title bold and em with code link gone quoted line numbered",
    );
  });

  it("handles empty input", () => {
    expect(stripMarkdown("")).toBe("");
    expect(stripMarkdown("   \n  ")).toBe("");
  });
});

describe("firstLine", () => {
  it("returns short text unchanged", () => {
    expect(firstLine("short", 10)).toBe("short");
    expect(firstLine("exact", 5)).toBe("exact");
  });

  it("truncates long text and trims trailing whitespace before the ellipsis", () => {
    expect(firstLine("1234567890", 5)).toBe("12345…");
    expect(firstLine("hello world", 6)).toBe("hello…");
    expect(firstLine("a".repeat(141)).endsWith("…")).toBe(true);
    expect(firstLine("a".repeat(141), 140)).toBe(`${"a".repeat(140)}…`);
  });
});

describe("formatCount", () => {
  it("uses singular only for one", () => {
    expect(formatCount(0, "note")).toBe("0 notes");
    expect(formatCount(1, "note")).toBe("1 note");
    expect(formatCount(2, "note")).toBe("2 notes");
  });

  it("supports custom plural labels", () => {
    expect(formatCount(1, "person", "people")).toBe("1 person");
    expect(formatCount(3, "person", "people")).toBe("3 people");
  });
});

describe("titleOrFallback", () => {
  it("keeps non-empty titles as written", () => {
    expect(titleOrFallback("Note title")).toBe("Note title");
    expect(titleOrFallback("  padded  ")).toBe("  padded  ");
  });

  it("uses the fallback for empty or whitespace titles", () => {
    expect(titleOrFallback("")).toBe("Untitled note");
    expect(titleOrFallback("   ")).toBe("Untitled note");
    expect(titleOrFallback("", "Untitled project")).toBe("Untitled project");
  });
});

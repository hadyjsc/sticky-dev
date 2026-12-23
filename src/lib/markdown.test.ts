import { beforeEach, describe, expect, it, vi } from "vitest";

import { highlightCode } from "./highlight";
import { renderMarkdown } from "./markdown";

vi.mock("./highlight", () => ({
  highlightCode: vi.fn(
    async (code: string, language: string, theme: string) =>
      `<pre data-lang="${language}" data-theme="${theme}">${code.trim()}</pre>`,
  ),
}));

const highlightMock = vi.mocked(highlightCode);

beforeEach(() => {
  highlightMock.mockClear();
});

describe("renderMarkdown", () => {
  it("keeps allowed http, https, and mailto links with safe rel attributes", async () => {
    const html = await renderMarkdown(
      "[docs](https://example.com/docs) [local](http://localhost:3000) [mail](mailto:dev@example.com)",
      "dark",
    );
    expect(html).toContain('<a href="https://example.com/docs" rel="noopener noreferrer">docs</a>');
    expect(html).toContain('<a href="http://localhost:3000" rel="noopener noreferrer">local</a>');
    expect(html).toContain('<a href="mailto:dev@example.com" rel="noopener noreferrer">mail</a>');
  });

  it("neutralizes links with disallowed schemes or relative targets", async () => {
    const html = await renderMarkdown(
      "[ftp](ftp://example.com/file) [relative](local.html) [nested **bold**](ftp://example.com/x)",
      "dark",
    );
    expect(html).not.toContain("<a");
    expect(html).not.toContain("href=");
    expect(html).not.toContain("ftp://");
    expect(html).toContain("<span>ftp</span>");
    expect(html).toContain("<span>relative</span>");
    expect(html).toContain("<span>nested <strong>bold</strong></span>");
  });

  it("blocks script, file, and data links and disables raw HTML", async () => {
    const html = await renderMarkdown(
      "[js](javascript:alert(1)) [file](file:///C:/Windows/win.ini) [data](data:text/html,hi)\n\n<script>alert(1)</script>\n\n**safe** <img src=x onerror=1>",
      "dark",
    );
    expect(html).not.toContain("<a");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("<strong>safe</strong>");
  });

  it("extracts fenced and indented code and replaces placeholders with highlighted blocks", async () => {
    const html = await renderMarkdown(
      '```ts title="demo"\nconst x = 1;\n```\n\n    plain block\n\n```\nno lang\n```',
      "light",
    );
    expect(highlightMock).toHaveBeenCalledTimes(3);
    expect(highlightMock).toHaveBeenNthCalledWith(1, "const x = 1;\n", "ts", "light");
    expect(highlightMock).toHaveBeenNthCalledWith(2, "plain block\n", "text", "light");
    expect(highlightMock).toHaveBeenNthCalledWith(3, "no lang\n", "text", "light");
    expect(html).not.toContain("data-md-code");
    expect(html).toContain(
      '<div class="md-code"><pre data-lang="ts" data-theme="light">const x = 1;</pre></div>',
    );
    expect(html).toContain(
      '<div class="md-code"><pre data-lang="text" data-theme="light">plain block</pre></div>',
    );
  });

  it("does not call the highlighter when there are no code blocks", async () => {
    await renderMarkdown("Just **text**", "light");
    expect(highlightMock).not.toHaveBeenCalled();
  });

  it("applies line breaks and linkification", async () => {
    const html = await renderMarkdown("line one\nline two\n\nhttps://example.com", "dark");
    expect(html).toContain("line one<br>");
    expect(html).toContain("line two");
    expect(html).toContain('<a href="https://example.com" rel="noopener noreferrer">');
  });
});

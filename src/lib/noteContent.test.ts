import { describe, expect, it } from "vitest";

import {
  looksLikeHtml,
  noteContentDisplayHtml,
  noteContentText,
  noteContentToEditorHtml,
} from "./noteContent";

describe("looksLikeHtml", () => {
  it("recognizes saved editor HTML", () => {
    expect(looksLikeHtml("<p>Hello</p>")).toBe(true);
    expect(looksLikeHtml("\n  <h2>Plan</h2><ul><li><p>Step</p></li></ul>")).toBe(true);
    expect(looksLikeHtml("<table><tbody><tr><td>Cell</td></tr></tbody></table>")).toBe(true);
  });

  it("keeps legacy markdown as markdown even when it mentions tags inline", () => {
    expect(looksLikeHtml("## Plan\n\n- Use <strong>care</strong>")).toBe(false);
    expect(looksLikeHtml("Plain text")).toBe(false);
    expect(looksLikeHtml("")).toBe(false);
  });
});

describe("noteContentToEditorHtml", () => {
  it("returns saved HTML unchanged", () => {
    const html = '<h2>Runbook</h2><p>Check <a href="https://example.com">docs</a></p>';
    expect(noteContentToEditorHtml(html)).toBe(html);
  });

  it("converts legacy markdown to safe HTML", () => {
    const html = noteContentToEditorHtml(
      "## Rollout\n\n- Check **status**\n- See https://example.com\n\n[ftp](ftp://example.com/file)",
    );
    expect(html).toContain("<h2>Rollout</h2>");
    expect(html).toContain("<strong>status</strong>");
    expect(html).toContain(
      '<a href="https://example.com" rel="noopener noreferrer">https://example.com</a>',
    );
    expect(html).toContain("<span>ftp</span>");
    expect(html).not.toContain("ftp://");
  });

  it("returns an empty string for blank content", () => {
    expect(noteContentToEditorHtml("   ")).toBe("");
  });
});

describe("noteContentDisplayHtml", () => {
  it("sanitizes saved HTML and wraps tables in a scrollable region", () => {
    const html = noteContentDisplayHtml(
      '<h2>Plan</h2><p onclick="alert(1)">Status <a href="javascript:alert(1)">bad</a> and <a href="https://example.com">docs</a></p><script>alert(1)</script><style>p{color:red}</style><table><tbody><tr><th rowspan="2" onclick="alert(1)">Step</th><td colspan="3" style="min-width:999px">Ship</td></tr></tbody></table>',
    );
    const root = document.createElement("div");
    root.innerHTML = html;

    expect(root.querySelector("h2")?.textContent).toBe("Plan");
    expect(root.querySelector("script")).toBeNull();
    expect(root.querySelector("style")).toBeNull();
    expect(root.innerHTML).not.toContain("onclick");
    expect(root.innerHTML).not.toContain("javascript:");

    const links = Array.from(root.querySelectorAll("a"));
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("docs");
    expect(links[0]).toHaveAttribute("href", "https://example.com");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");
    expect(root.querySelector("p span")?.textContent).toBe("bad");

    const wrapper = root.querySelector(".note-table-scroll");
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveAttribute("tabindex", "0");
    expect(wrapper).toHaveAttribute("role", "region");
    expect(wrapper).toHaveAttribute("aria-label", "Scrollable note table");
    const table = wrapper?.querySelector("table");
    expect(table).not.toBeNull();
    expect(wrapper?.firstElementChild).toBe(table);
    expect(table?.querySelector("th")).toHaveAttribute("rowspan", "2");
    expect(table?.querySelector("td")).toHaveAttribute("colspan", "3");
    expect(table?.querySelector("td")).not.toHaveAttribute("style");
  });

  it("keeps safe resized table widths and cell colwidth while stripping other styles", () => {
    const html = noteContentDisplayHtml(
      '<table style="min-width: 320px; background: url(javascript:alert(1)); width: 9999px" onclick="alert(1)"><colgroup><col style="color: red; width: 160px" width="120" onclick="alert(1)"><col style="min-width: 9999px; position: fixed"></colgroup><tbody><tr><th colwidth="160, 200">Step</th><td colwidth="bad" style="min-width: 999px">Ship</td></tr></tbody></table>',
    );
    const root = document.createElement("div");
    root.innerHTML = html;

    const table = root.querySelector("table");
    expect(table).toHaveAttribute("style", "width: 4000px; min-width: 320px");
    expect(table).not.toHaveAttribute("onclick");
    expect(root.innerHTML).not.toContain("javascript:");
    expect(root.innerHTML).not.toContain("background");
    expect(root.innerHTML).not.toContain("position");

    const cols = Array.from(root.querySelectorAll("colgroup > col"));
    expect(cols).toHaveLength(2);
    expect(cols[0]).toHaveAttribute("style", "width: 160px");
    expect(cols[0]).toHaveAttribute("width", "120");
    expect(cols[1]).toHaveAttribute("style", "min-width: 4000px");

    expect(root.querySelector("th")).toHaveAttribute("colwidth", "160,200");
    const cell = root.querySelector("td");
    expect(cell).not.toHaveAttribute("colwidth");
    expect(cell).not.toHaveAttribute("style");
  });

  it("renders checklist items as read-only checkboxes with safe labels", () => {
    const html = noteContentDisplayHtml(
      '<ul data-type="taskList" onclick="alert(1)"><li data-type="taskItem" data-checked="true" style="color:red"><label><input type="checkbox" checked><span></span></label><div><p onclick="alert(1)">Verified <strong>backup</strong><script>alert(1)</script></p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Notify team</p></div></li></ul><input type="checkbox" aria-label="Rogue control">',
    );
    const root = document.createElement("div");
    root.innerHTML = html;

    const list = root.querySelector('ul[data-type="taskList"]');
    expect(list).not.toBeNull();
    expect(root.querySelector("label")).toBeNull();
    expect(root.innerHTML).not.toContain("onclick");
    expect(root.innerHTML).not.toContain("style=");
    expect(root.querySelector("script")).toBeNull();

    const items = Array.from(root.querySelectorAll('li[data-type="taskItem"]'));
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAttribute("data-checked", "true");
    expect(items[0]).toHaveTextContent("Verified backup");
    const completed = items[0].querySelector('input[type="checkbox"]');
    expect(completed).toBeDisabled();
    expect(completed).toBeChecked();
    expect(completed).toHaveAttribute("aria-label", "Completed checklist item: Verified backup");

    expect(items[1]).toHaveAttribute("data-checked", "false");
    const open = items[1].querySelector('input[type="checkbox"]');
    expect(open).toBeDisabled();
    expect(open).not.toBeChecked();
    expect(open).toHaveAttribute("aria-label", "Open checklist item: Notify team");
    expect(root.querySelectorAll("input[type='checkbox']")).toHaveLength(2);
  });

  it("converts legacy markdown into sanitized display HTML", () => {
    const html = noteContentDisplayHtml(
      "## Rollout\n\n- Check **now**\n- [bad](javascript:alert(1))",
    );
    const root = document.createElement("div");
    root.innerHTML = html;
    expect(root.querySelector("h2")?.textContent).toBe("Rollout");
    expect(root.querySelector("strong")?.textContent).toBe("now");
    expect(root.querySelector("a")).toBeNull();
    expect(root.querySelector("a[href]")).toBeNull();
    expect(root.innerHTML).not.toContain('href="javascript');
  });

  it("returns an empty string for blank content", () => {
    expect(noteContentDisplayHtml("")).toBe("");
    expect(noteContentDisplayHtml("   ")).toBe("");
  });
});

describe("noteContentText", () => {
  it("extracts readable text from HTML blocks, lists, and tables", () => {
    const html =
      "<h2>Rollout</h2><p>Deploy <strong>Friday</strong>.</p><ul><li><p>Backup</p></li><li><p>Verify</p></li></ul><table><tbody><tr><th>Step</th><td>Owner</td></tr></tbody></table>";
    expect(noteContentText(html)).toBe("Rollout Deploy Friday. Backup Verify Step Owner");
  });

  it("extracts checklist item text from task lists", () => {
    const html =
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked><span></span></label><div><p>Verified backup</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Notify team</p></div></li></ul>';
    expect(noteContentText(html)).toBe("Verified backup Notify team");
  });

  it("decodes entities and ignores scripts and styles", () => {
    const html = "<p>Fish &amp; chips</p><script>alert(1)</script><style>p{color:red}</style>";
    expect(noteContentText(html)).toBe("Fish & chips");
  });

  it("strips legacy markdown for older notes", () => {
    expect(noteContentText("## Rollout\n\n- **Backup** now")).toBe("Rollout Backup now");
  });

  it("returns an empty string for blank content", () => {
    expect(noteContentText("")).toBe("");
    expect(noteContentText("   ")).toBe("");
  });
});

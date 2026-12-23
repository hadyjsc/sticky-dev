import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWorkspace } from "../state/workspace";
import type { Note } from "../types";
import { NoteContentSection } from "./NoteContentSection";

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

const workspaceMock = vi.mocked(useWorkspace);
const updateNote = vi.fn();
const flushNote = vi.fn();

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 5,
    projectId: 1,
    title: "Architecture",
    color: "amber",
    pinned: false,
    sortOrder: 0,
    trustedForCommands: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    deletedAt: null,
    archivedAt: null,
    bodyHtml: "",
    ...overrides,
  };
}

function getEditor(): HTMLElement {
  return screen.getByRole("textbox", { name: "Write note content" });
}

function lastSavedHtml(): string {
  const calls = updateNote.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  const last = calls[calls.length - 1];
  expect(last[0]).toBe(5);
  expect(last[2]).toBe(false);
  return (last[1] as { bodyHtml: string }).bodyHtml;
}

function parseHtml(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  return container;
}

function selectAllInEditor(): void {
  const editor = getEditor();
  editor.focus();
  const range = document.createRange();
  range.selectNodeContents(editor);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}

beforeEach(() => {
  vi.clearAllMocks();
  workspaceMock.mockReturnValue({
    updateNote,
    flushNote,
  } as unknown as ReturnType<typeof useWorkspace>);
});

describe("NoteContentSection", () => {
  it("renders the rich-text editor immediately with formatting controls", async () => {
    render(<NoteContentSection note={makeNote()} />);

    const editor = getEditor();
    expect(editor).toHaveAttribute("contenteditable", "true");
    expect(editor).toHaveAttribute("id", "note-content-body");
    expect(editor).toHaveClass("markdown-body", "rich-editor-content");
    expect(screen.getByRole("toolbar", { name: "Note content formatting" })).toBeInTheDocument();
    expect(screen.getByLabelText("Text style")).toHaveValue("paragraph");
    expect(
      within(screen.getByLabelText("Text style"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Paragraph", "Heading 1", "Heading 2", "Heading 3"]);

    for (const name of [
      "Bold",
      "Italic",
      "Underline",
      "Strikethrough",
      "Clear formatting",
      "Bullet list",
      "Numbered list",
      "Checklist",
      "Insert table",
      "Insert link",
      "Insert symbol",
      "Undo",
      "Redo",
    ]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Checklist" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Decrease indent" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Increase indent" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Write" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Preview" })).not.toBeInTheDocument();
    expect(editor.querySelector("[data-placeholder]")).not.toBeNull();

    fireEvent.blur(editor);
    await waitFor(() => expect(flushNote).toHaveBeenCalledWith(5));
  });

  it("shows saved HTML and converts legacy markdown without showing syntax", async () => {
    const view = render(
      <NoteContentSection
        note={makeNote({
          bodyHtml: "<h2>Plan</h2><p>Hello <strong>world</strong></p>",
        })}
      />,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Plan" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Write note content" })).toHaveTextContent(
      "PlanHello world",
    );
    expect(getEditor().innerHTML).not.toContain("&lt;h2");

    view.unmount();
    render(
      <NoteContentSection
        note={makeNote({
          id: 6,
          bodyHtml: "## Rollout\n\n- Check https://example.com\n- [bad](javascript:alert(1))",
        })}
      />,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Rollout" })).toBeInTheDocument();
    expect(screen.getByRole("list")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "https://example.com" });
    expect(link).toHaveAttribute("href", "https://example.com");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("target", "_blank");
    expect(getEditor()).not.toHaveTextContent("## Rollout");
    expect(getEditor()).toHaveTextContent("bad");
  });

  it("applies heading styles and inline marks through the toolbar", async () => {
    const user = userEvent.setup();
    const view = render(<NoteContentSection note={makeNote({ bodyHtml: "<p>Intro text</p>" })} />);

    await user.selectOptions(screen.getByLabelText("Text style"), "2");
    expect(lastSavedHtml()).toContain("<h2>Intro text</h2>");
    expect(screen.getByLabelText("Text style")).toHaveValue("2");

    await user.selectOptions(screen.getByLabelText("Text style"), "paragraph");
    expect(lastSavedHtml()).toContain("<p>Intro text</p>");
    expect(lastSavedHtml()).not.toContain("<h2>");
    view.unmount();
    updateNote.mockClear();

    const marks: [string, string][] = [
      ["Bold", "strong"],
      ["Italic", "em"],
      ["Underline", "u"],
      ["Strikethrough", "s"],
    ];
    for (const [label, tag] of marks) {
      const fresh = render(
        <NoteContentSection note={makeNote({ bodyHtml: "<p>Intro text</p>" })} />,
      );
      selectAllInEditor();
      const button = screen.getByRole("button", { name: label });
      await user.click(button);
      await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "true"));
      expect(lastSavedHtml()).toContain(`<${tag}>Intro text</${tag}>`);
      fresh.unmount();
      updateNote.mockClear();
    }
  });

  it("clears pasted formatting and resets content to plain paragraphs", async () => {
    const user = userEvent.setup();
    render(
      <NoteContentSection
        note={makeNote({
          bodyHtml:
            '<h2><strong><em>Pasted heading</em></strong></h2><ul><li><p><a href="https://example.com">Link</a> item</p></li></ul><blockquote><p>Quoted line</p></blockquote>',
        })}
      />,
    );

    selectAllInEditor();
    await user.click(screen.getByRole("button", { name: "Clear formatting" }));

    const saved = parseHtml(lastSavedHtml());
    expect(saved.querySelector("h2")).toBeNull();
    expect(saved.querySelector("strong, em, u, s, a, ul, ol, li, blockquote")).toBeNull();
    expect(saved.querySelectorAll("p").length).toBeGreaterThanOrEqual(1);
    expect(saved.textContent).toContain("Pasted heading");
    expect(saved.textContent).toContain("Link item");
    expect(saved.textContent).toContain("Quoted line");
  });

  it("toggles bullet and numbered lists and supports undo and redo", async () => {
    const user = userEvent.setup();
    render(<NoteContentSection note={makeNote({ bodyHtml: "<p>Intro text</p>" })} />);

    await user.click(screen.getByRole("button", { name: "Bullet list" }));
    expect(lastSavedHtml()).toContain("<ul><li><p>Intro text</p></li></ul>");
    expect(screen.getByRole("button", { name: "Bullet list" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(lastSavedHtml()).toContain("<p>Intro text</p>"));
    expect(lastSavedHtml()).not.toContain("<ul>");
    await user.click(screen.getByRole("button", { name: "Redo" }));
    await waitFor(() => expect(lastSavedHtml()).toContain("<ul><li><p>Intro text</p></li></ul>"));

    await user.click(screen.getByRole("button", { name: "Numbered list" }));
    expect(lastSavedHtml()).toContain("<ol><li><p>Intro text</p></li></ol>");
  });

  it("inserts checklists and saves checked state toggled in the editor", async () => {
    const user = userEvent.setup();
    render(<NoteContentSection note={makeNote({ bodyHtml: "<p>Intro text</p>" })} />);

    const checklistButton = screen.getByRole("button", { name: "Checklist" });
    expect(checklistButton).toHaveAttribute("aria-pressed", "false");
    await user.click(checklistButton);
    await waitFor(() => expect(checklistButton).toHaveAttribute("aria-pressed", "true"));

    const initial = parseHtml(lastSavedHtml());
    const taskList = initial.querySelector('ul[data-type="taskList"]');
    const taskItem = initial.querySelector('li[data-type="taskItem"]');
    expect(taskList).not.toBeNull();
    expect(taskItem).not.toBeNull();
    expect(taskItem).toHaveAttribute("data-checked", "false");
    expect(taskItem).toHaveTextContent("Intro text");
    expect(initial.querySelector("label")).not.toBeNull();

    const checkbox = screen.getByRole("checkbox", { name: "Checklist item: Intro text" });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    await waitFor(() => {
      const saved = parseHtml(lastSavedHtml());
      expect(saved.querySelector('li[data-type="taskItem"]')).toHaveAttribute(
        "data-checked",
        "true",
      );
      expect(
        saved.querySelector('li[data-type="taskItem"] input[type="checkbox"]'),
      ).toHaveAttribute("checked");
    });
    expect(checkbox).toBeChecked();
  });

  it("inserts a table with a header row and offers contextual table actions", async () => {
    const user = userEvent.setup();
    render(<NoteContentSection note={makeNote({ bodyHtml: "<p>Intro text</p>" })} />);

    const toolbar = screen.getByRole("toolbar", { name: "Note content formatting" });
    const tableButton = within(toolbar).getByRole("button", { name: "Insert table" });
    await user.click(tableButton);
    const panel = screen.getByRole("group", { name: "Insert table" });
    expect(tableButton).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(within(panel).getByLabelText("Rows"), { target: { value: "2" } });
    fireEvent.change(within(panel).getByLabelText("Columns"), { target: { value: "3" } });
    expect(within(panel).getByLabelText("Header row")).toBeChecked();
    await user.click(within(panel).getByRole("button", { name: "Insert table" }));

    expect(screen.queryByRole("group", { name: "Insert table" })).not.toBeInTheDocument();
    const editor = getEditor();
    expect(editor.querySelector(".tableWrapper")).not.toBeNull();
    expect(editor.querySelectorAll(".tableWrapper colgroup > col")).toHaveLength(3);
    const table = parseHtml(lastSavedHtml());
    expect(table.querySelectorAll("table")).toHaveLength(1);
    expect(table.querySelectorAll("colgroup > col")).toHaveLength(3);
    expect(table.querySelectorAll("tr")).toHaveLength(2);
    expect(table.querySelectorAll("th")).toHaveLength(3);
    expect(table.querySelectorAll("td")).toHaveLength(3);

    const actions = screen.getByRole("group", { name: "Table actions" });
    const actionButtons: [string, string][] = [
      ["Add row below", "add_row_below"],
      ["Add column right", "add_column_right"],
      ["Delete row", "table_rows"],
      ["Delete column", "view_column"],
      ["Merge column", "combine_columns"],
      ["Merge cells", "cell_merge"],
      ["Split cell", "vertical_split"],
      ["Header column", "view_week"],
      ["Delete table", "delete"],
    ];
    for (const [name, icon] of actionButtons) {
      const button = within(actions).getByRole("button", { name });
      expect(button).toHaveAttribute("aria-label", name);
      expect(button).toHaveAttribute("title");
      expect(button.textContent?.trim()).toBe(icon);
      expect(button.querySelector(".material-symbols-outlined")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
    }
    expect(within(actions).getByRole("button", { name: "Merge cells" })).toBeDisabled();
    expect(within(actions).getByRole("button", { name: "Split cell" })).toBeDisabled();
    await user.click(within(actions).getByRole("button", { name: "Add row below" }));
    await waitFor(() => expect(parseHtml(lastSavedHtml()).querySelectorAll("tr")).toHaveLength(3));
    await user.click(within(actions).getByRole("button", { name: "Merge column" }));
    await waitFor(() =>
      expect(parseHtml(lastSavedHtml()).querySelector("th[rowspan='3']")).not.toBeNull(),
    );
    expect(within(actions).getByRole("button", { name: "Split cell" })).toBeEnabled();
    await user.click(within(actions).getByRole("button", { name: "Split cell" }));
    await waitFor(() => {
      const table = parseHtml(lastSavedHtml());
      expect(table.querySelector("th[rowspan='3']")).toBeNull();
      expect(table.querySelectorAll("th, td")).toHaveLength(9);
    });
    await user.click(within(actions).getByRole("button", { name: "Delete table" }));
    await waitFor(() => expect(lastSavedHtml()).not.toContain("<table"));
  });

  it("inserts a table with a header column and toggles header column cells", async () => {
    const user = userEvent.setup();
    render(<NoteContentSection note={makeNote({ bodyHtml: "<p>Intro text</p>" })} />);

    await user.click(screen.getByRole("button", { name: "Insert table" }));
    const panel = screen.getByRole("group", { name: "Insert table" });
    fireEvent.change(within(panel).getByLabelText("Rows"), { target: { value: "2" } });
    fireEvent.change(within(panel).getByLabelText("Columns"), { target: { value: "2" } });
    const headerColumn = within(panel).getByLabelText("Header column");
    expect(headerColumn).not.toBeChecked();
    expect(within(panel).getByLabelText("Header row")).toBeChecked();
    await user.click(headerColumn);
    expect(headerColumn).toBeChecked();
    await user.click(within(panel).getByRole("button", { name: "Insert table" }));

    const inserted = parseHtml(lastSavedHtml());
    expect(inserted.querySelectorAll("th")).toHaveLength(3);
    expect(inserted.querySelectorAll("td")).toHaveLength(1);

    const actions = screen.getByRole("group", { name: "Table actions" });
    const toggle = within(actions).getByRole("button", { name: "Header column" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.click(toggle);
    await waitFor(() => {
      const toggled = parseHtml(lastSavedHtml());
      expect(toggled.querySelectorAll("th")).toHaveLength(2);
      expect(toggled.querySelectorAll("td")).toHaveLength(2);
    });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it("restores saved resized table column widths in the editor", async () => {
    render(
      <NoteContentSection
        note={makeNote({
          bodyHtml:
            '<table style="width: 560px"><colgroup><col style="width: 200px"><col style="width: 360px"></colgroup><tbody><tr><th colwidth="200"><p>A</p></th><td colwidth="360"><p>B</p></td></tr></tbody></table>',
        })}
      />,
    );

    const editor = getEditor();
    const table = editor.querySelector<HTMLTableElement>(".tableWrapper table");
    expect(table).not.toBeNull();
    expect(table?.style.width).toBe("560px");
    const cols = Array.from(editor.querySelectorAll<HTMLTableColElement>("colgroup > col"));
    expect(cols.map((col) => col.style.width)).toEqual(["200px", "360px"]);
  });

  it("splits merged cells back into individual cells", async () => {
    const user = userEvent.setup();
    render(
      <NoteContentSection
        note={makeNote({
          bodyHtml:
            "<table><tbody><tr><th colspan='2'><p>Merged</p></th></tr><tr><td><p>A</p></td><td><p>B</p></td></tr></tbody></table>",
        })}
      />,
    );

    const actions = screen.getByRole("group", { name: "Table actions" });
    const splitButton = within(actions).getByRole("button", { name: "Split cell" });
    expect(splitButton).toBeEnabled();
    await user.click(splitButton);
    await waitFor(() => {
      const table = parseHtml(lastSavedHtml());
      expect(table.querySelector("th[colspan='2']")).toBeNull();
      expect(table.querySelectorAll("th, td")).toHaveLength(4);
    });
  });

  it("validates link details, inserts safe links, and edits or removes existing links", async () => {
    const user = userEvent.setup();
    const view = render(<NoteContentSection note={makeNote({ bodyHtml: "<p>Intro text</p>" })} />);

    await user.click(screen.getByRole("button", { name: "Insert link" }));
    const dialog = screen.getByRole("dialog", { name: "Insert link" });
    await user.click(within(dialog).getByRole("button", { name: "Insert link" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter the text to display for this link.",
    );

    await user.type(within(dialog).getByLabelText("Text to display"), "Docs");
    await user.click(within(dialog).getByRole("button", { name: "Insert link" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a link address.");

    await user.type(within(dialog).getByLabelText("Link address"), "javascript:alert(1)");
    await user.click(within(dialog).getByRole("button", { name: "Insert link" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter an http, https, or mailto link address.",
    );
    expect(updateNote).not.toHaveBeenCalled();

    await user.clear(within(dialog).getByLabelText("Link address"));
    await user.type(within(dialog).getByLabelText("Link address"), "example.com/docs");
    await user.click(within(dialog).getByRole("button", { name: "Insert link" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const inserted = parseHtml(lastSavedHtml());
    const anchor = inserted.querySelector("a");
    expect(anchor).not.toBeNull();
    expect(anchor).toHaveTextContent("Docs");
    expect(anchor).toHaveAttribute("href", "https://example.com/docs");
    expect(anchor).toHaveAttribute("target", "_blank");
    expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
    expect(inserted.textContent).toContain("Intro text");
    view.unmount();
    updateNote.mockClear();

    render(
      <NoteContentSection
        note={makeNote({
          bodyHtml: '<p><a href="https://old.example/docs">Old</a> tail</p>',
        })}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Insert link" }));
    const editDialog = screen.getByRole("dialog", { name: "Edit link" });
    expect(within(editDialog).getByLabelText("Text to display")).toHaveValue("Old");
    expect(within(editDialog).getByLabelText("Link address")).toHaveValue(
      "https://old.example/docs",
    );

    await user.clear(within(editDialog).getByLabelText("Link address"));
    await user.type(within(editDialog).getByLabelText("Link address"), "https://new.example");
    await user.click(within(editDialog).getByRole("button", { name: "Update link" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const updated = parseHtml(lastSavedHtml());
    expect(updated.querySelector("a")).toHaveAttribute("href", "https://new.example");
    expect(updated.querySelector("a")).toHaveTextContent("Old");

    await user.click(screen.getByRole("button", { name: "Insert link" }));
    const removeDialog = screen.getByRole("dialog", { name: "Edit link" });
    await user.click(within(removeDialog).getByRole("button", { name: "Remove link" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const removed = parseHtml(lastSavedHtml());
    expect(removed.querySelector("a")).toBeNull();
    expect(removed.textContent).toBe("Old tail");
  });

  it("inserts symbols and closes symbol and table panels with Escape", async () => {
    const user = userEvent.setup();
    render(<NoteContentSection note={makeNote({ bodyHtml: "<p>Intro text</p>" })} />);

    const symbolButton = screen.getByRole("button", { name: "Insert symbol" });
    await user.click(symbolButton);
    expect(symbolButton).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("group", { name: "Insert a symbol" });
    await user.click(within(panel).getByRole("button", { name: "Insert check mark" }));
    expect(screen.queryByRole("group", { name: "Insert a symbol" })).not.toBeInTheDocument();
    expect(parseHtml(lastSavedHtml()).textContent).toContain("✓Intro text");

    await user.click(symbolButton);
    fireEvent.keyDown(screen.getByRole("group", { name: "Insert a symbol" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Insert a symbol" })).not.toBeInTheDocument();
    expect(symbolButton).toHaveFocus();

    const tableButton = screen.getByRole("button", { name: "Insert table" });
    await user.click(tableButton);
    fireEvent.keyDown(screen.getByRole("group", { name: "Insert table" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Insert table" })).not.toBeInTheDocument();
    expect(tableButton).toHaveFocus();
  });

  it("saves converted legacy markdown as HTML when the note is edited", async () => {
    const user = userEvent.setup();
    render(<NoteContentSection note={makeNote({ bodyHtml: "## Plan\n\n- One" })} />);

    expect(screen.getByRole("heading", { level: 2, name: "Plan" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Text style"), "paragraph");
    await waitFor(() => expect(updateNote).toHaveBeenCalled());
    const html = lastSavedHtml();
    expect(html).toContain("<p>Plan</p>");
    expect(html).toContain("<ul><li><p>One</p></li></ul>");
    expect(html).not.toContain("##");
  });
});

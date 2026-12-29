import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWorkspace } from "../state/workspace";
import type { Note } from "../types";
import { NoteDetail } from "./NoteDetail";

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

vi.mock("./NoteContentSection", () => ({
  NoteContentSection: ({ note }: { note: { id: number } }) => <div>Note content {note.id}</div>,
}));

vi.mock("./TodoSection", () => ({
  TodoSection: ({ note }: { note: { id: number } }) => <div>Todos panel {note.id}</div>,
}));

vi.mock("./CodeSection", () => ({
  CodeSection: ({ note }: { note: { id: number } }) => <div>Code panel {note.id}</div>,
}));

vi.mock("./AttachmentsSection", () => ({
  AttachmentsSection: ({ note }: { note: { id: number } }) => (
    <div>Attachments panel {note.id}</div>
  ),
}));

vi.mock("./CommandsSection", () => ({
  CommandsSection: ({ note }: { note: { id: number } }) => <div>Commands panel {note.id}</div>,
}));

vi.mock("./ColorPicker", () => ({
  ColorPicker: () => null,
}));

vi.mock("./ConfirmDialog", () => ({
  ConfirmDialog: () => null,
}));

vi.mock("./MoveNoteDialog", () => ({
  MoveNoteDialog: () => null,
}));

vi.mock("./TemplateDialogs", () => ({
  SaveTemplateDialog: () => null,
}));

const workspaceMock = vi.mocked(useWorkspace);

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 1,
    projectId: 1,
    title: "Deploy runbook",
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

beforeEach(() => {
  vi.clearAllMocks();
  workspaceMock.mockReturnValue({
    projects: [],
    todos: [
      {
        id: 1,
        noteId: 1,
        title: "Backup",
        bodyMarkdown: "",
        status: "open",
        sortOrder: 0,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        showOnSticky: true,
      },
      {
        id: 2,
        noteId: 1,
        title: "Verify",
        bodyMarkdown: "",
        status: "done",
        sortOrder: 1,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        showOnSticky: true,
      },
    ],
    codeBlocks: [
      {
        id: 1,
        noteId: 1,
        title: "Restart",
        language: "bash",
        code: "echo ok",
        sortOrder: 0,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        showOnSticky: true,
      },
    ],
    attachments: [
      {
        id: 1,
        noteId: 1,
        mode: "copy",
        sourcePath: "C:\\files\\runbook.pdf",
        storedPath: "C:\\store\\runbook.pdf",
        originalName: "runbook.pdf",
        mimeType: "application/pdf",
        kind: "pdf",
        sizeBytes: 2048,
        sortOrder: 0,
        createdAt: "2026-01-01T00:00:00Z",
        showOnSticky: true,
      },
    ],
    commands: [
      {
        id: 1,
        noteId: 1,
        title: "Deploy",
        kind: "shell",
        shell: "bash",
        wslDistro: "",
        cwd: "C:\\work",
        commandText: "npm run deploy",
        appPath: "",
        appIcon: "",
        envVars: [],
        sortOrder: 0,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        showOnSticky: true,
        groupId: null,
        groupOrder: 0,
      },
    ],
    updateNote: vi.fn(),
    flushNote: vi.fn(),
    deleteNote: vi.fn(),
    moveNote: vi.fn(),
  } as unknown as ReturnType<typeof useWorkspace>);
});

describe("NoteDetail item tabs", () => {
  it("shows compact tabs with counts and only the active panel visible", async () => {
    const user = userEvent.setup();
    render(<NoteDetail note={makeNote()} />);

    const tablist = screen.getByRole("tablist", { name: "Note items" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs).toHaveLength(4);
    expect(tabs[0]).toHaveTextContent(/Todos\s*2/);
    expect(tabs[1]).toHaveTextContent(/Code\s*1/);
    expect(tabs[2]).toHaveTextContent(/Files\s*1/);
    expect(tabs[3]).toHaveTextContent(/Commands\s*1/);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveAttribute("tabindex", "0");
    expect(tabs[1]).toHaveAttribute("tabindex", "-1");
    expect(screen.getByText("Todos panel 1")).toBeVisible();
    expect(screen.getByText("Code panel 1")).not.toBeVisible();
    expect(document.getElementById("note-panel-todos")).not.toHaveAttribute("hidden");
    expect(document.getElementById("note-panel-code")).toHaveAttribute("hidden");

    await user.click(tabs[1]);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("tabindex", "0");
    expect(screen.getByText("Code panel 1")).toBeVisible();
    expect(screen.getByText("Todos panel 1")).not.toBeVisible();
    expect(document.getElementById("note-panel-todos")).toHaveAttribute("hidden");
    expect(document.getElementById("note-panel-code")).not.toHaveAttribute("hidden");

    await user.click(tabs[2]);
    expect(screen.getByText("Attachments panel 1")).toBeVisible();
    await user.click(tabs[3]);
    expect(screen.getByText("Commands panel 1")).toBeVisible();
  });

  it("moves between tabs with arrow, Home, and End keys and resets on note change", async () => {
    const view = render(<NoteDetail note={makeNote()} />);
    const tabs = within(screen.getByRole("tablist", { name: "Note items" })).getAllByRole("tab");

    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveFocus();

    fireEvent.keyDown(tabs[1], { key: "End" });
    expect(tabs[3]).toHaveAttribute("aria-selected", "true");
    expect(tabs[3]).toHaveFocus();

    fireEvent.keyDown(tabs[3], { key: "ArrowRight" });
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveFocus();

    fireEvent.keyDown(tabs[0], { key: "ArrowLeft" });
    expect(tabs[3]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tabs[3], { key: "Home" });
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");

    const user = userEvent.setup();
    await user.click(tabs[1]);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    const nextNote = makeNote({ id: 2, title: "Second note" });
    view.rerender(<NoteDetail note={nextNote} />);
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /Todos/ })).toHaveAttribute("aria-selected", "true"),
    );
  });
});

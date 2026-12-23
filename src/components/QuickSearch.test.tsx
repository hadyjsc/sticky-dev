import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWorkspace } from "../state/workspace";
import type { Note, Project, Todo } from "../types";
import { QuickSearch } from "./QuickSearch";

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

const workspaceMock = vi.mocked(useWorkspace);

function makeProject(overrides: Partial<Project>): Project {
  return {
    id: 1,
    name: "Deployment",
    color: "amber",
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    deletedAt: null,
    ...overrides,
  };
}

function makeNote(overrides: Partial<Note>): Note {
  return {
    id: 1,
    projectId: 1,
    title: "Note",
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

function makeTodo(overrides: Partial<Todo>): Todo {
  return {
    id: 1,
    noteId: 1,
    title: "Todo",
    bodyMarkdown: "",
    status: "open",
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    showOnSticky: true,
    ...overrides,
  };
}

const projects = [
  makeProject({ id: 1, name: "Deployment" }),
  makeProject({ id: 2, name: "Design notes", color: "sage" }),
];

const notes = [
  makeNote({ id: 10, projectId: 1, title: "Deploy checklist", color: "sage" }),
  makeNote({ id: 11, projectId: 1, title: "Server rotation" }),
  makeNote({ id: 12, projectId: 2, title: "" }),
];

const todos = [
  makeTodo({
    id: 100,
    noteId: 11,
    title: "Deploy service",
    bodyMarkdown: "Run `deploy.ps1` after **backup**",
  }),
  makeTodo({
    id: 101,
    noteId: 12,
    title: "Write copy",
    bodyMarkdown: "Mention deployment window in release email",
  }),
];

function setupWorkspace() {
  workspaceMock.mockReturnValue({
    projects,
    notes,
    todos,
  } as unknown as ReturnType<typeof useWorkspace>);
}

function renderSearch(overrides: Partial<Parameters<typeof QuickSearch>[0]> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    onOpenProject: vi.fn(),
    onOpenNote: vi.fn(),
    ...overrides,
  };
  const view = render(<QuickSearch {...props} />);
  return { props, ...view };
}

beforeEach(() => {
  workspaceMock.mockReset();
  setupWorkspace();
});

describe("QuickSearch", () => {
  it("shows the empty prompt and focuses the input when opened", async () => {
    const { props } = renderSearch();
    const input = screen.getByRole("combobox", {
      name: /Search notes, note content, todos, and projects/i,
    });
    await waitFor(() => expect(input).toHaveFocus());
    expect(screen.getByRole("heading", { name: "Quick search" })).toBeInTheDocument();
    expect(
      screen.getByText("Search note titles, note content, todo text, and project names."),
    ).toBeInTheDocument();
    expect(screen.getByText("Type to search")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("matches projects, note titles, and todo text with helpful sublabels", async () => {
    const user = userEvent.setup();
    renderSearch();
    const input = screen.getByRole("combobox");
    await user.type(input, "  DEPLOY  ");

    expect(input).toHaveValue("  DEPLOY  ");
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", "quick-search-results");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(4);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(within(options[0]).getByText("Deployment")).toBeInTheDocument();
    expect(within(options[0]).getByText("2 notes · Open project")).toBeInTheDocument();
    expect(within(options[0]).getByText("Project")).toBeInTheDocument();

    expect(within(options[1]).getByText("Deploy checklist")).toBeInTheDocument();
    expect(within(options[1]).getByText("Deployment")).toBeInTheDocument();

    expect(within(options[2]).getByText("Server rotation")).toBeInTheDocument();
    expect(
      within(options[2]).getByText("Deployment · Matched todo: Deploy service"),
    ).toBeInTheDocument();

    expect(within(options[3]).getByText("Untitled note")).toBeInTheDocument();
    expect(
      within(options[3]).getByText(
        "Design notes · Matched todo: Mention deployment window in release email",
      ),
    ).toBeInTheDocument();

    expect(screen.getByText("4 results")).toBeInTheDocument();
  });

  it("navigates results with arrow keys, wraps around, and opens the active note", async () => {
    const user = userEvent.setup();
    const { props } = renderSearch();
    const input = screen.getByRole("combobox");
    await user.type(input, "deploy");
    const options = screen.getAllByRole("option");

    await user.keyboard("{ArrowDown}");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(input).toHaveAttribute("aria-activedescendant", "quick-search-result-note-10");

    await user.keyboard("{ArrowUp}");
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowUp}");
    expect(options[3]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowDown}");
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowDown}{Enter}");
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onOpenNote).toHaveBeenCalledWith(notes[0]);
    expect(props.onOpenProject).not.toHaveBeenCalled();
  });

  it("selects projects and notes with the mouse and updates the active row on hover", async () => {
    const user = userEvent.setup();
    const { props } = renderSearch();
    await user.type(screen.getByRole("combobox"), "deploy");
    const options = screen.getAllByRole("option");

    await user.hover(options[2]);
    expect(options[2]).toHaveAttribute("aria-selected", "true");

    await user.click(options[0]);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onOpenProject).toHaveBeenCalledWith(1);
    expect(props.onOpenNote).not.toHaveBeenCalled();
  });

  it("shows a no-match message and clears the query back to the prompt", async () => {
    const user = userEvent.setup();
    renderSearch();
    const input = screen.getByRole("combobox");
    await user.type(input, "zzz");

    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText(/No matches for/)).toBeInTheDocument();
    expect(screen.getByText("0 results")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input).toHaveValue("");
    await waitFor(() => expect(input).toHaveFocus());
    expect(
      screen.getByText("Search note titles, note content, todo text, and project names."),
    ).toBeInTheDocument();
  });

  it("resets the query when reopened and exposes the close control", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderSearch();
    await user.type(screen.getByRole("combobox"), "deploy");
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);

    rerender(<QuickSearch {...props} open={false} />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

    rerender(<QuickSearch {...props} open />);
    expect(screen.getByRole("combobox")).toHaveValue("");
    expect(screen.getByText("Type to search")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close quick search" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves archived notes out of search results and project counts", async () => {
    const user = userEvent.setup();
    workspaceMock.mockReturnValue({
      projects,
      notes: [
        makeNote({ id: 10, projectId: 1, title: "Deploy checklist", color: "sage" }),
        makeNote({
          id: 13,
          projectId: 1,
          title: "Deploy archived runbook",
          archivedAt: "2026-02-01T10:00:00Z",
        }),
      ],
      todos: [],
    } as unknown as ReturnType<typeof useWorkspace>);
    renderSearch();
    await user.type(screen.getByRole("combobox"), "deploy");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(within(options[0]).getByText("1 note · Open project")).toBeInTheDocument();
    expect(within(options[1]).getByText("Deploy checklist")).toBeInTheDocument();
    expect(screen.queryByText("Deploy archived runbook")).not.toBeInTheDocument();
  });

  it("matches note content and labels the content excerpt", async () => {
    const user = userEvent.setup();
    workspaceMock.mockReturnValue({
      projects,
      notes: [
        makeNote({
          id: 20,
          projectId: 1,
          title: "Weekly review",
          bodyHtml: "<h2>Rollout</h2><p>Deploy window opens Friday. See https://example.com</p>",
        }),
      ],
      todos: [],
    } as unknown as ReturnType<typeof useWorkspace>);
    renderSearch();
    await user.type(screen.getByRole("combobox"), "deploy");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(within(options[1]).getByText("Weekly review")).toBeInTheDocument();
    expect(
      within(options[1]).getByText(
        "Deployment · Matched note content: Rollout Deploy window opens Friday. See https://example.com",
      ),
    ).toBeInTheDocument();
  });
});

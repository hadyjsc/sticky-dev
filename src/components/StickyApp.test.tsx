import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "../lib/api";
import { showNotice } from "../lib/notice";
import { useWorkspace } from "../state/workspace";
import type { Attachment, CodeBlock, Command, Note, Todo } from "../types";
import StickyApp from "./StickyApp";

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  stickyWindowInfo: vi.fn(),
  stickyReady: vi.fn(),
  setStickyWindowTitle: vi.fn(),
  startStickyDrag: vi.fn(),
  startStickyResize: vi.fn(),
  setStickyAlwaysOnTop: vi.fn(),
  openMainWindow: vi.fn(),
  dockStickyWindow: vi.fn(),
  closeStickyWindow: vi.fn(),
  runCommandInMain: vi.fn(),
}));

vi.mock("../lib/notice", () => ({
  showNotice: vi.fn(),
}));

vi.mock("./NoticeRegion", () => ({
  NoticeRegion: () => null,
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

function makeCodeBlock(overrides: Partial<CodeBlock>): CodeBlock {
  return {
    id: 1,
    noteId: 1,
    title: "Snippet",
    language: "bash",
    code: "echo visible",
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    showOnSticky: true,
    ...overrides,
  };
}

function makeAttachment(overrides: Partial<Attachment>): Attachment {
  return {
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
    ...overrides,
  };
}

function makeCommand(overrides: Partial<Command>): Command {
  return {
    id: 1,
    noteId: 1,
    title: "Restart service",
    kind: "shell",
    shell: "bash",
    wslDistro: "",
    cwd: "C:\\work",
    commandText: "systemctl restart app",
    appPath: "",
    appIcon: "",
    envVars: [],
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    showOnSticky: true,
    groupId: null,
    groupOrder: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.stickyWindowInfo).mockResolvedValue({ noteId: 1, slot: 1 });
  vi.mocked(api.stickyReady).mockResolvedValue(undefined);
  vi.mocked(api.setStickyWindowTitle).mockResolvedValue(undefined);
  vi.mocked(api.closeStickyWindow).mockResolvedValue(undefined);
  vi.mocked(api.runCommandInMain).mockResolvedValue(undefined);
});

function mockWorkspace(
  items: {
    note?: Note;
    notes?: Note[];
    todos?: Todo[];
    codeBlocks?: CodeBlock[];
    attachments?: Attachment[];
    commands?: Command[];
  } = {},
) {
  workspaceMock.mockReturnValue({
    status: "ready",
    loadError: null,
    reload: vi.fn(),
    persistError: null,
    settings: { stickyAlwaysOnTop: true },
    notes: items.notes ?? [items.note ?? makeNote()],
    todos: items.todos ?? [],
    codeBlocks: items.codeBlocks ?? [],
    attachments: items.attachments ?? [],
    commands: items.commands ?? [],
    createTodo: vi.fn(),
    updateTodo: vi.fn(),
  } as unknown as ReturnType<typeof useWorkspace>);
}

describe("StickyApp item visibility", () => {
  it("shows only items marked visible and renders compact attachments and commands", async () => {
    mockWorkspace({
      todos: [
        makeTodo({ id: 1, title: "Visible todo" }),
        makeTodo({ id: 2, title: "Hidden todo", status: "done", showOnSticky: false }),
      ],
      codeBlocks: [
        makeCodeBlock({ id: 1, title: "Visible snippet", code: "echo visible" }),
        makeCodeBlock({ id: 2, title: "Hidden snippet", code: "echo hidden", showOnSticky: false }),
      ],
      attachments: [
        makeAttachment({ id: 1, originalName: "runbook.pdf" }),
        makeAttachment({ id: 2, originalName: "secret.txt", kind: "text", showOnSticky: false }),
      ],
      commands: [
        makeCommand({ id: 1, title: "Restart service", commandText: "systemctl restart app" }),
        makeCommand({
          id: 2,
          title: "Hidden command",
          commandText: "rm -rf /tmp/cache",
          showOnSticky: false,
        }),
      ],
    });

    render(<StickyApp />);
    await screen.findByRole("heading", { name: "Deploy runbook" });

    expect(screen.getByText("Visible todo")).toBeInTheDocument();
    expect(screen.queryByText("Hidden todo")).not.toBeInTheDocument();
    expect(screen.getByText("Visible snippet")).toBeInTheDocument();
    expect(screen.queryByText("Hidden snippet")).not.toBeInTheDocument();
    expect(screen.getByText("runbook.pdf")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
    expect(screen.queryByText("secret.txt")).not.toBeInTheDocument();
    expect(screen.getByText("Restart service")).toBeInTheDocument();
    expect(screen.getByText("systemctl restart app")).toBeInTheDocument();
    expect(screen.getByText("bash")).toBeInTheDocument();
    expect(screen.queryByText("Hidden command")).not.toBeInTheDocument();
    expect(screen.queryByText("rm -rf /tmp/cache")).not.toBeInTheDocument();
    expect(screen.getByText(/1\/2/)).toBeInTheDocument();
  });

  it("shows a truthful empty state when every item is hidden", async () => {
    mockWorkspace({
      todos: [makeTodo({ title: "Hidden todo", showOnSticky: false })],
      codeBlocks: [makeCodeBlock({ title: "Hidden snippet", showOnSticky: false })],
      attachments: [makeAttachment({ originalName: "hidden.pdf", showOnSticky: false })],
      commands: [
        makeCommand({ title: "Hidden command", commandText: "echo hidden", showOnSticky: false }),
      ],
    });

    render(<StickyApp />);
    await screen.findByRole("heading", { name: "Deploy runbook" });

    expect(screen.getByText("Nothing shown on floating sticky")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Everything in this note is hidden from the floating sticky. Use the eye icons in the main window to show items again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Hidden todo")).not.toBeInTheDocument();
    expect(screen.queryByText("Hidden snippet")).not.toBeInTheDocument();
    expect(screen.queryByText("hidden.pdf")).not.toBeInTheDocument();
    expect(screen.queryByText("Hidden command")).not.toBeInTheDocument();
  });

  it("keeps note content visible when every item is hidden", async () => {
    mockWorkspace({
      note: makeNote({ bodyHtml: "<p>Always visible body</p>" }),
      todos: [makeTodo({ title: "Hidden todo", showOnSticky: false })],
    });

    render(<StickyApp />);
    await screen.findByRole("heading", { name: "Deploy runbook" });

    expect(screen.getByText("Always visible body")).toBeInTheDocument();
    expect(screen.queryByText("Nothing shown on floating sticky")).not.toBeInTheDocument();
    expect(screen.queryByText("Hidden todo")).not.toBeInTheDocument();
  });

  it("closes the window when the open note is deleted in the main app", async () => {
    mockWorkspace();
    const { rerender } = render(<StickyApp />);
    await screen.findByRole("heading", { name: "Deploy runbook" });

    mockWorkspace({ notes: [] });
    rerender(<StickyApp />);

    await waitFor(() => expect(api.closeStickyWindow).toHaveBeenCalledTimes(1));
  });
});

describe("StickyApp command runs", () => {
  it("runs only visible commands in the main app terminal dock", async () => {
    const user = userEvent.setup();
    mockWorkspace({
      commands: [
        makeCommand({ id: 1, title: "Restart service" }),
        makeCommand({ id: 2, title: "Hidden command", showOnSticky: false }),
      ],
    });

    render(<StickyApp />);
    await screen.findByRole("heading", { name: "Deploy runbook" });

    expect(
      screen.queryByRole("button", { name: /Run command Hidden command/ }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Run command Restart service in terminal dock" }),
    );

    await waitFor(() => expect(api.runCommandInMain).toHaveBeenCalledWith(1));
    expect(showNotice).not.toHaveBeenCalled();
  });

  it("shows the backend error when the main app cannot start the command", async () => {
    const user = userEvent.setup();
    mockWorkspace({ commands: [makeCommand({ id: 1, title: "Restart service" })] });
    vi.mocked(api.runCommandInMain).mockRejectedValue(new Error("Main app unavailable."));

    render(<StickyApp />);
    await screen.findByRole("heading", { name: "Deploy runbook" });
    await user.click(
      screen.getByRole("button", { name: "Run command Restart service in terminal dock" }),
    );

    await waitFor(() => expect(showNotice).toHaveBeenCalledWith("Main app unavailable.", 4200));
  });

  it("shows application rows with their icon and hands off to the main app", async () => {
    const user = userEvent.setup();
    mockWorkspace({
      commands: [
        makeCommand({
          id: 4,
          title: "Open editor",
          kind: "app",
          shell: "",
          cwd: "",
          commandText: "C:\\Apps\\Code.exe",
          appPath: "C:\\Apps\\Code.exe",
          appIcon: "data:image/png;base64,iVBORw0KGgo=",
        }),
      ],
    });

    render(<StickyApp />);
    await screen.findByRole("heading", { name: "Deploy runbook" });

    expect(screen.getByText("Open editor")).toBeInTheDocument();
    expect(screen.getByText("app")).toBeInTheDocument();
    expect(screen.getByText("C:\\Apps\\Code.exe")).toBeInTheDocument();
    expect(
      document.querySelector('img[src="data:image/png;base64,iVBORw0KGgo="]'),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Launch application Open editor in main app" }),
    );
    await waitFor(() => expect(api.runCommandInMain).toHaveBeenCalledWith(4));
  });
});

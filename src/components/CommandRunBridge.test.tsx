import { listen } from "@tauri-apps/api/event";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "../lib/api";
import { showNotice } from "../lib/notice";
import { useTerminal } from "../state/terminal";
import { useWorkspace } from "../state/workspace";
import type { Command, Note } from "../types";
import { CommandRunBridge } from "./CommandRunBridge";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

vi.mock("../lib/api", () => ({
  takePendingCommandRuns: vi.fn(),
  runAppCommand: vi.fn(),
}));

vi.mock("../lib/notice", () => ({
  showNotice: vi.fn(),
}));

vi.mock("../state/terminal", () => ({
  useTerminal: vi.fn(),
}));

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

const listenMock = vi.mocked(listen);
const workspaceMock = vi.mocked(useWorkspace);
const terminalMock = vi.mocked(useTerminal);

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

function makeCommand(overrides: Partial<Command> = {}): Command {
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

function mockWorkspace(note: Note, commands: Command[]) {
  const updateNote = vi.fn();
  workspaceMock.mockReturnValue({
    status: "ready",
    notes: [note],
    commands,
    updateNote,
  } as unknown as ReturnType<typeof useWorkspace>);
  return { updateNote };
}

beforeEach(() => {
  vi.clearAllMocks();
  listenMock.mockResolvedValue(() => undefined);
  vi.mocked(api.takePendingCommandRuns).mockResolvedValue([]);
  vi.mocked(api.runAppCommand).mockResolvedValue({
    id: 1,
    noteId: 1,
    commandId: 1,
    title: "Open editor",
    kind: "app",
    shell: "",
    wslDistro: "",
    cwd: "",
    commandText: "C:\\Apps\\Code.exe",
    appPath: "C:\\Apps\\Code.exe",
    envVars: [],
    runMode: "app",
    status: "launched",
    startedAt: "2026-01-01T00:00:00Z",
    endedAt: null,
    exitCode: null,
  });
  terminalMock.mockReturnValue({
    runCommandInTab: vi.fn(async () => undefined),
  } as unknown as ReturnType<typeof useTerminal>);
});

describe("CommandRunBridge", () => {
  it("runs pending commands directly in the terminal dock for trusted notes", async () => {
    const command = makeCommand();
    mockWorkspace(makeNote({ trustedForCommands: true }), [command]);
    vi.mocked(api.takePendingCommandRuns).mockResolvedValue([command.id]);
    const runCommandInTab = vi.fn(async () => undefined);
    terminalMock.mockReturnValue({ runCommandInTab } as unknown as ReturnType<typeof useTerminal>);
    render(<CommandRunBridge />);

    await waitFor(() => expect(runCommandInTab).toHaveBeenCalledWith(command));
    expect(
      screen.queryByRole("alertdialog", { name: "Run this command?" }),
    ).not.toBeInTheDocument();
    expect(showNotice).not.toHaveBeenCalled();
  });

  it("asks for confirmation on untrusted notes and saves trust when checked", async () => {
    const user = userEvent.setup();
    const command = makeCommand();
    const { updateNote } = mockWorkspace(makeNote(), [command]);
    vi.mocked(api.takePendingCommandRuns).mockResolvedValue([command.id]);
    const runCommandInTab = vi.fn(async () => undefined);
    terminalMock.mockReturnValue({ runCommandInTab } as unknown as ReturnType<typeof useTerminal>);
    render(<CommandRunBridge />);

    const dialog = await screen.findByRole("alertdialog", { name: "Run this command?" });
    expect(screen.getByText("Restart service")).toBeInTheDocument();
    expect(screen.getByText("systemctl restart app")).toBeInTheDocument();
    expect(runCommandInTab).not.toHaveBeenCalled();

    await user.click(screen.getByRole("checkbox", { name: /Trust this note/i }));
    await user.click(screen.getByRole("button", { name: /^Run/ }));

    await waitFor(() => expect(runCommandInTab).toHaveBeenCalledWith(command));
    expect(updateNote).toHaveBeenCalledWith(1, { trustedForCommands: true }, true);
    expect(showNotice).toHaveBeenCalledWith(
      "Note trusted for commands. Run skips the dialog from now on.",
    );
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("cancels an untrusted pending run without starting a terminal", async () => {
    const user = userEvent.setup();
    const command = makeCommand();
    mockWorkspace(makeNote(), [command]);
    vi.mocked(api.takePendingCommandRuns).mockResolvedValue([command.id]);
    const runCommandInTab = vi.fn(async () => undefined);
    terminalMock.mockReturnValue({ runCommandInTab } as unknown as ReturnType<typeof useTerminal>);
    render(<CommandRunBridge />);

    await screen.findByRole("alertdialog", { name: "Run this command?" });
    await user.click(screen.getByRole("button", { name: /Cancel/ }));

    await waitFor(() =>
      expect(
        screen.queryByRole("alertdialog", { name: "Run this command?" }),
      ).not.toBeInTheDocument(),
    );
    expect(runCommandInTab).not.toHaveBeenCalled();
  });

  it("pulls a new run when the sticky window signals the main window", async () => {
    const command = makeCommand();
    mockWorkspace(makeNote({ trustedForCommands: true }), [command]);
    const runCommandInTab = vi.fn(async () => undefined);
    terminalMock.mockReturnValue({ runCommandInTab } as unknown as ReturnType<typeof useTerminal>);
    let handler: (() => void) | null = null;
    listenMock.mockImplementation(async (_event, callback) => {
      handler = () => callback({ payload: command.id } as never);
      return () => undefined;
    });
    render(<CommandRunBridge />);

    await waitFor(() =>
      expect(listenMock).toHaveBeenCalledWith("sticky-run-command", expect.any(Function)),
    );
    await waitFor(() => expect(handler).not.toBeNull());
    vi.mocked(api.takePendingCommandRuns).mockResolvedValue([command.id]);

    await act(async () => {
      handler?.();
    });

    await waitFor(() => expect(runCommandInTab).toHaveBeenCalledWith(command));
  });

  it("launches pending application commands without opening a terminal tab", async () => {
    const user = userEvent.setup();
    const app = makeCommand({
      id: 5,
      title: "Open editor",
      kind: "app",
      shell: "",
      wslDistro: "",
      cwd: "",
      commandText: "C:\\Apps\\Code.exe",
      appPath: "C:\\Apps\\Code.exe",
    });
    mockWorkspace(makeNote(), [app]);
    vi.mocked(api.takePendingCommandRuns).mockResolvedValue([app.id]);
    const runCommandInTab = vi.fn(async () => undefined);
    terminalMock.mockReturnValue({ runCommandInTab } as unknown as ReturnType<typeof useTerminal>);
    render(<CommandRunBridge />);

    const dialog = await screen.findByRole("alertdialog", {
      name: "Launch this application?",
    });
    expect(screen.getByText("C:\\Apps\\Code.exe")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Launch/ }));

    await waitFor(() => expect(api.runAppCommand).toHaveBeenCalledWith(5));
    expect(runCommandInTab).not.toHaveBeenCalled();
    expect(showNotice).toHaveBeenCalledWith("Launched Open editor.");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });
});

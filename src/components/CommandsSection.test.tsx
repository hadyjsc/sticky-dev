import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

import * as api from "../lib/api";
import { showNotice } from "../lib/notice";
import { useTerminal } from "../state/terminal";
import { useWorkspace } from "../state/workspace";
import {
  DEFAULT_SETTINGS,
  type Command,
  type CommandGroup,
  type Note,
  type ShellKind,
} from "../types";
import { CommandsSection } from "./CommandsSection";

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

vi.mock("../state/terminal", () => ({
  useTerminal: vi.fn(),
}));

vi.mock("../lib/notice", () => ({
  showNotice: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  runCommandInNewWindow: vi.fn(),
  runAppCommand: vi.fn(),
  listInstalledApps: vi.fn(),
  inspectApp: vi.fn(),
  listWslDistros: vi.fn(),
  listCommandRuns: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

const workspaceMock = vi.mocked(useWorkspace);
const terminalMock = vi.mocked(useTerminal);

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 1,
    projectId: 1,
    title: "Ops",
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

function makeGroup(overrides: Partial<CommandGroup> = {}): CommandGroup {
  return {
    id: 10,
    noteId: 1,
    title: "WebMethod",
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeCommand(overrides: Partial<Command> = {}): Command {
  return {
    id: 1,
    noteId: 1,
    title: "Redis",
    kind: "shell",
    shell: "powershell",
    wslDistro: "",
    cwd: "C:\\work",
    commandText: "redis-server",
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

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res();
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(
  options: {
    commands?: Command[];
    commandGroups?: CommandGroup[];
    shells?: ShellKind[];
    runInTab?: (command: Command) => Promise<void>;
  } = {},
) {
  const runCommandInTab = vi.fn(
    options.runInTab ??
      (async (command: Command): Promise<void> => {
        void command;
      }),
  );
  terminalMock.mockReturnValue({
    runCommandInTab,
  } as unknown as ReturnType<typeof useTerminal>);

  const workspace = {
    commands: options.commands ?? [],
    commandGroups: options.commandGroups ?? [],
    settings: { ...DEFAULT_SETTINGS, defaultWorkingFolder: "C:\\work" },
    availableShells: options.shells ?? (["powershell", "cmd", "wsl"] as ShellKind[]),
    createCommand: vi.fn(async (noteId: number, _input: unknown): Promise<Command> => {
      return makeCommand({ id: 99, noteId });
    }),
    updateCommand: vi.fn(async (id: number, _patch: unknown): Promise<Command> => {
      return makeCommand({ id });
    }),
    deleteCommand: vi.fn(async (): Promise<void> => undefined),
    reorderCommands: vi.fn(async (): Promise<void> => undefined),
    createCommandGroup: vi.fn(async (noteId: number, title: string): Promise<CommandGroup> => {
      return makeGroup({ id: 99, noteId, title });
    }),
    updateCommandGroup: vi.fn(async (id: number, title: string): Promise<CommandGroup> => {
      return makeGroup({ id, title });
    }),
    deleteCommandGroup: vi.fn(async (): Promise<void> => undefined),
    setCommandGroup: vi.fn(async (commandId: number): Promise<Command> => {
      return makeCommand({ id: commandId });
    }),
    reorderGroupCommands: vi.fn(async (): Promise<void> => undefined),
    updateNote: vi.fn(),
  };

  workspaceMock.mockReturnValue(workspace as unknown as ReturnType<typeof useWorkspace>);
  return { workspace, runCommandInTab };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.runCommandInNewWindow).mockResolvedValue({ launcher: "windows-terminal" });
  vi.mocked(api.runAppCommand).mockResolvedValue({
    id: 1,
    noteId: 1,
    commandId: 1,
    title: "App",
    kind: "app",
    shell: "",
    wslDistro: "",
    cwd: "",
    commandText: "C:\\Apps\\tool.exe",
    appPath: "C:\\Apps\\tool.exe",
    envVars: [],
    runMode: "app",
    status: "launched",
    startedAt: "2026-01-01T00:00:00Z",
    endedAt: null,
    exitCode: null,
  });
  vi.mocked(api.listInstalledApps).mockResolvedValue([]);
  vi.mocked(api.inspectApp).mockResolvedValue({
    id: "c:\\custom\\tool.exe",
    name: "Tool",
    path: "C:\\Custom\\Tool.exe",
    icon: "data:image/png;base64,iVBORw0KGgo=",
  });
  vi.mocked(api.listWslDistros).mockResolvedValue([]);
  vi.mocked(api.listCommandRuns).mockResolvedValue([]);
});

describe("CommandsSection groups", () => {
  it("shows ordered group steps with numbers and keeps ungrouped commands separate", () => {
    const group = makeGroup();
    setup({
      commandGroups: [group],
      commands: [
        makeCommand({
          id: 2,
          title: "IS",
          shell: "powershell",
          commandText: "is",
          sortOrder: 1,
          groupId: 10,
          groupOrder: 1,
        }),
        makeCommand({
          id: 1,
          title: "Redis",
          shell: "wsl",
          wslDistro: "Ubuntu",
          commandText: "redis-server",
          sortOrder: 0,
          groupId: 10,
          groupOrder: 0,
        }),
        makeCommand({ id: 3, title: "Lint", commandText: "npm run lint", sortOrder: 2 }),
      ],
    });

    render(<CommandsSection note={makeNote()} />);

    const groupCard = screen.getByRole("article", { name: "WebMethod" });
    expect(within(groupCard).getByText("2 steps, one terminal at a time")).toBeInTheDocument();

    const steps = within(
      within(groupCard).getByRole("list", { name: "Steps in WebMethod" }),
    ).getAllByRole("listitem");
    expect(steps).toHaveLength(2);
    expect(steps[0]).toHaveTextContent("1.");
    expect(steps[0]).toHaveTextContent("Redis");
    expect(steps[0]).toHaveTextContent("WSL");
    expect(steps[0]).toHaveTextContent("redis-server");
    expect(steps[1]).toHaveTextContent("2.");
    expect(steps[1]).toHaveTextContent("IS");
    expect(steps[1]).toHaveTextContent("is");

    expect(
      within(groupCard).getByRole("button", {
        name: "Run command group WebMethod in terminal dock",
      }),
    ).toBeEnabled();
    expect(
      within(groupCard).getByRole("combobox", { name: "Add existing command to group WebMethod" }),
    ).toBeEnabled();

    expect(screen.getByRole("heading", { name: "Ungrouped commands" })).toBeInTheDocument();
    const ungrouped = screen.getByRole("heading", { name: "Ungrouped commands" })
      .parentElement as HTMLElement;
    expect(within(ungrouped).getByText("Lint")).toBeInTheDocument();
    expect(within(ungrouped).getByText("npm run lint")).toBeInTheDocument();
  });

  it("collapses and expands group details while keeping header actions available", async () => {
    const user = userEvent.setup();
    setup({
      commandGroups: [makeGroup()],
      commands: [
        makeCommand({
          id: 1,
          title: "Redis",
          groupId: 10,
          groupOrder: 0,
        }),
      ],
    });

    render(<CommandsSection note={makeNote()} />);

    const groupCard = screen.getByRole("article", { name: "WebMethod" });
    const steps = within(groupCard).getByRole("list", { name: "Steps in WebMethod" });
    const addCommand = within(groupCard).getByRole("combobox", {
      name: "Add existing command to group WebMethod",
    });
    const collapseButton = within(groupCard).getByRole("button", {
      name: "Collapse group WebMethod",
    });
    expect(steps).toBeVisible();
    expect(addCommand).toBeVisible();
    expect(collapseButton).toHaveAttribute("aria-expanded", "true");

    await user.click(collapseButton);

    expect(
      within(groupCard).getByRole("button", { name: "Expand group WebMethod" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(steps).not.toBeVisible();
    expect(addCommand).not.toBeVisible();
    expect(within(groupCard).getByText("1 step, one terminal at a time")).toBeInTheDocument();
    expect(
      within(groupCard).getByRole("button", {
        name: "Run command group WebMethod in terminal dock",
      }),
    ).toBeEnabled();

    await user.click(within(groupCard).getByRole("button", { name: "Expand group WebMethod" }));

    expect(steps).toBeVisible();
    expect(addCommand).toBeVisible();
  });

  it("shows empty group guidance and disables running until the group has a step", () => {
    setup({ commandGroups: [makeGroup()] });

    render(<CommandsSection note={makeNote()} />);

    const groupCard = screen.getByRole("article", { name: "WebMethod" });
    expect(within(groupCard).getByText("No steps yet")).toBeInTheDocument();
    expect(
      within(groupCard).getByText(
        "No commands in this group yet. Add a saved command below, or choose this group when you add a command.",
      ),
    ).toBeInTheDocument();
    expect(
      within(groupCard).getByRole("button", {
        name: "Run command group WebMethod in terminal dock",
      }),
    ).toBeDisabled();
    expect(
      within(groupCard).getByRole("button", { name: "Run options for command group WebMethod" }),
    ).toBeDisabled();
    expect(
      within(groupCard).getByRole("combobox", { name: "Add existing command to group WebMethod" }),
    ).toBeDisabled();
    expect(screen.getByRole("option", { name: "No ungrouped commands" })).toBeInTheDocument();
    expect(screen.getByText("Every command is in a group.")).toBeInTheDocument();
  });

  it("validates and creates a named group", async () => {
    const user = userEvent.setup();
    const { workspace } = setup();

    render(<CommandsSection note={makeNote()} />);

    await user.click(screen.getByRole("button", { name: "New group" }));
    expect(screen.getByRole("heading", { name: "New command group" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create group" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Group name cannot be empty.");
    expect(workspace.createCommandGroup).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Group name"), "  WebMethod  ");
    await user.click(screen.getByRole("button", { name: "Create group" }));

    await waitFor(() => expect(workspace.createCommandGroup).toHaveBeenCalledWith(1, "WebMethod"));
    expect(showNotice).toHaveBeenCalledWith("Group created.");
    expect(screen.queryByRole("heading", { name: "New command group" })).not.toBeInTheDocument();
  });

  it("renames a group, adds an existing command to it, and deletes it after confirmation", async () => {
    const user = userEvent.setup();
    const { workspace } = setup({
      commandGroups: [makeGroup()],
      commands: [makeCommand({ id: 20, title: "IS", commandText: "is" })],
    });

    render(<CommandsSection note={makeNote()} />);

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Add existing command to group WebMethod" }),
      "20",
    );
    await waitFor(() => expect(workspace.setCommandGroup).toHaveBeenCalledWith(20, 10));

    await user.click(screen.getByRole("button", { name: "Rename group WebMethod" }));
    const nameInput = screen.getByLabelText("Group name");
    expect(nameInput).toHaveValue("WebMethod");
    await user.clear(nameInput);
    await user.type(nameInput, "API");
    await user.click(screen.getByRole("button", { name: "Save group" }));
    await waitFor(() => expect(workspace.updateCommandGroup).toHaveBeenCalledWith(10, "API"));
    expect(showNotice).toHaveBeenCalledWith("Group updated.");

    await user.click(screen.getByRole("button", { name: "Delete group WebMethod" }));
    const dialog = screen.getByRole("dialog", { name: "Delete this command group?" });
    expect(
      within(dialog).getByText(
        "This deletes the group and its step order. Its commands stay saved and move back to ungrouped commands. Terminals already open are not affected.",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Delete group" }));

    await waitFor(() => expect(workspace.deleteCommandGroup).toHaveBeenCalledWith(10));
    expect(showNotice).toHaveBeenCalledWith(
      "Command group deleted. Its commands are now ungrouped.",
    );
    expect(
      screen.queryByRole("heading", { name: "Delete this command group?" }),
    ).not.toBeInTheDocument();
  });

  it("assigns a newly created command to the chosen group", async () => {
    const user = userEvent.setup();
    const { workspace } = setup({ commandGroups: [makeGroup()] });
    workspace.createCommand.mockResolvedValue(
      makeCommand({ id: 99, title: "Run IS", commandText: "is" }),
    );

    render(<CommandsSection note={makeNote()} />);

    await user.click(screen.getByRole("button", { name: "Add command" }));
    await user.type(screen.getByLabelText("Title (optional)"), "Run IS");
    await user.type(screen.getByLabelText("Command"), "is");
    await user.selectOptions(screen.getByLabelText("Group (optional)"), "10");

    const form = screen.getByLabelText("Command").closest("form");
    expect(form).not.toBeNull();
    await user.click(within(form as HTMLFormElement).getByRole("button", { name: "Add command" }));

    await waitFor(() =>
      expect(workspace.createCommand).toHaveBeenCalledWith(1, {
        title: "Run IS",
        kind: "shell",
        shell: "powershell",
        wslDistro: "",
        cwd: "C:\\work",
        commandText: "is",
        appPath: "",
        appIcon: "",
        envVars: [],
      }),
    );
    await waitFor(() => expect(workspace.setCommandGroup).toHaveBeenCalledWith(99, 10));
    expect(showNotice).toHaveBeenCalledWith("Command added.");
  });

  it("reorders group steps and preserves grouped slots when reordering ungrouped commands", async () => {
    const commands = [
      makeCommand({ id: 1, title: "Redis", sortOrder: 0, groupId: 10, groupOrder: 0 }),
      makeCommand({ id: 2, title: "IS", sortOrder: 1, groupId: 10, groupOrder: 1 }),
      makeCommand({ id: 3, title: "Lint", sortOrder: 2 }),
      makeCommand({ id: 4, title: "Format", sortOrder: 3 }),
    ];
    const { workspace } = setup({ commandGroups: [makeGroup()], commands });

    render(<CommandsSection note={makeNote()} />);

    fireEvent.keyDown(screen.getByRole("button", { name: /^Reorder Redis\./ }), {
      key: "ArrowDown",
      altKey: true,
    });
    await waitFor(() => expect(workspace.reorderGroupCommands).toHaveBeenCalledWith(10, [2, 1]));

    fireEvent.keyDown(screen.getByRole("button", { name: /^Reorder Lint\./ }), {
      key: "ArrowDown",
      altKey: true,
    });
    await waitFor(() => expect(workspace.reorderCommands).toHaveBeenCalledWith(1, [1, 2, 4, 3]));
  });
});

describe("CommandsSection sequential group runs", () => {
  it("waits for each terminal tab to finish opening before starting the next step", async () => {
    const user = userEvent.setup();
    const first = deferred();
    const second = deferred();
    const redis = makeCommand({
      id: 1,
      title: "Redis",
      shell: "wsl",
      wslDistro: "Ubuntu",
      commandText: "redis-server",
      groupId: 10,
      groupOrder: 0,
    });
    const is = makeCommand({
      id: 2,
      title: "IS",
      shell: "powershell",
      commandText: "is",
      sortOrder: 1,
      groupId: 10,
      groupOrder: 1,
    });
    const { runCommandInTab } = setup({
      commandGroups: [makeGroup()],
      commands: [redis, is],
      runInTab: (command) => (command.id === 1 ? first.promise : second.promise),
    });

    render(<CommandsSection note={makeNote()} />);

    await user.click(
      screen.getByRole("button", { name: "Run command group WebMethod in terminal dock" }),
    );
    expect(
      screen.getByRole("alertdialog", { name: "Run this command group?" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Run group/ }));

    await waitFor(() => expect(runCommandInTab).toHaveBeenCalledTimes(1));
    expect(runCommandInTab).toHaveBeenNthCalledWith(1, redis);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Starting 1 of 2…/ })).toBeDisabled(),
    );
    expect(runCommandInTab).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve();
    });

    await waitFor(() => expect(runCommandInTab).toHaveBeenCalledTimes(2));
    expect(runCommandInTab).toHaveBeenNthCalledWith(2, is);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Starting 2 of 2…/ })).toBeDisabled(),
    );

    await act(async () => {
      second.resolve();
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Run this command group?" }),
      ).not.toBeInTheDocument(),
    );
    expect(showNotice).toHaveBeenCalledWith("Opened 2 terminal tabs for WebMethod in order.");
  });

  it("stops later steps on failure and reports which step failed", async () => {
    const user = userEvent.setup();
    const first = makeCommand({ id: 1, title: "Redis", groupId: 10, groupOrder: 0 });
    const second = makeCommand({
      id: 2,
      title: "IS",
      commandText: "is",
      sortOrder: 1,
      groupId: 10,
      groupOrder: 1,
    });
    const third = makeCommand({
      id: 3,
      title: "Health",
      commandText: "curl health",
      sortOrder: 2,
      groupId: 10,
      groupOrder: 2,
    });
    const { workspace, runCommandInTab } = setup({
      commandGroups: [makeGroup()],
      commands: [first, second, third],
      runInTab: (command) => {
        if (command.id === 2) {
          return Promise.reject(new Error("shell missing"));
        }
        return Promise.resolve();
      },
    });

    render(<CommandsSection note={makeNote()} />);

    await user.click(
      screen.getByRole("button", { name: "Run command group WebMethod in terminal dock" }),
    );
    await user.click(screen.getByRole("button", { name: /^Run group/ }));

    await waitFor(() =>
      expect(showNotice).toHaveBeenCalledWith("Step 2 of 3 (IS) failed: shell missing", 7000),
    );
    expect(runCommandInTab.mock.calls.map(([command]) => command.id)).toEqual([1, 2]);
    expect(
      screen.queryByRole("heading", { name: "Run this command group?" }),
    ).not.toBeInTheDocument();
    expect(workspace.updateNote).not.toHaveBeenCalled();
  });

  it("runs trusted notes directly in order from the new-window menu with one summary notice", async () => {
    const user = userEvent.setup();
    const first = makeCommand({ id: 1, title: "Redis", groupId: 10, groupOrder: 0 });
    const second = makeCommand({
      id: 2,
      title: "IS",
      commandText: "is",
      sortOrder: 1,
      groupId: 10,
      groupOrder: 1,
    });
    setup({ commandGroups: [makeGroup()], commands: [first, second] });

    render(<CommandsSection note={makeNote({ trustedForCommands: true })} />);

    await user.click(
      screen.getByRole("button", { name: "Run options for command group WebMethod" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Run group in new window" }));

    expect(
      screen.queryByRole("heading", { name: "Run this command group?" }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(api.runCommandInNewWindow).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.runCommandInNewWindow).mock.calls).toEqual([[1], [2]]);
    await waitFor(() =>
      expect(showNotice).toHaveBeenCalledWith("Opened 2 new windows for WebMethod in order."),
    );
    expect(showNotice).not.toHaveBeenCalledWith("Command opened in a new Windows Terminal window.");
  });

  it("records trust from the group dialog without showing the summary notice", async () => {
    const user = userEvent.setup();
    const { workspace } = setup({
      commandGroups: [makeGroup()],
      commands: [
        makeCommand({ id: 1, title: "Redis", groupId: 10, groupOrder: 0 }),
        makeCommand({
          id: 2,
          title: "IS",
          sortOrder: 1,
          groupId: 10,
          groupOrder: 1,
        }),
      ],
    });

    render(<CommandsSection note={makeNote()} />);

    await user.click(
      screen.getByRole("button", { name: "Run command group WebMethod in terminal dock" }),
    );
    await user.click(screen.getByRole("checkbox", { name: /Trust this note/i }));
    await user.click(screen.getByRole("button", { name: /^Run group/ }));

    await waitFor(() =>
      expect(workspace.updateNote).toHaveBeenCalledWith(1, { trustedForCommands: true }, true),
    );
    expect(showNotice).toHaveBeenCalledWith(
      "Note trusted for commands. Run skips the dialog from now on.",
    );
    expect(showNotice).not.toHaveBeenCalledWith("Opened 2 terminal tabs for WebMethod in order.");
  });
});

describe("CommandsSection application commands", () => {
  it("renders application commands with their icon and launches them directly", async () => {
    const user = userEvent.setup();
    const app = makeCommand({
      id: 7,
      title: "Open editor",
      kind: "app",
      shell: "",
      wslDistro: "",
      cwd: "",
      commandText: "C:\\Apps\\Code.exe",
      appPath: "C:\\Apps\\Code.exe",
      appIcon: "data:image/png;base64,iVBORw0KGgo=",
    });
    setup({ commands: [app] });

    render(<CommandsSection note={makeNote({ trustedForCommands: true })} />);

    expect(screen.getByRole("heading", { name: "Open editor" })).toBeInTheDocument();
    expect(screen.getByText("C:\\Apps\\Code.exe")).toBeInTheDocument();
    expect(screen.getByText("app")).toBeInTheDocument();
    expect(
      document.querySelector('img[src="data:image/png;base64,iVBORw0KGgo="]'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Run options for command Open editor/ }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Launch application Open editor" }));

    await waitFor(() => expect(api.runAppCommand).toHaveBeenCalledWith(7));
    expect(showNotice).toHaveBeenCalledWith("Launched Open editor.");
  });

  it("creates an application command from the installed application picker", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listInstalledApps).mockResolvedValue([
      {
        id: "c:\\apps\\code.exe",
        name: "Code",
        path: "C:\\Apps\\Code.exe",
        icon: "data:image/png;base64,iVBORw0KGgo=",
      },
      {
        id: "c:\\apps\\notepad.exe",
        name: "Notepad",
        path: "C:\\Apps\\notepad.exe",
        icon: "",
      },
    ]);
    const { workspace } = setup();
    workspace.createCommand.mockResolvedValue(
      makeCommand({
        id: 99,
        title: "Open editor",
        kind: "app",
        shell: "",
        cwd: "",
        commandText: "C:\\Apps\\Code.exe",
        appPath: "C:\\Apps\\Code.exe",
        appIcon: "data:image/png;base64,iVBORw0KGgo=",
      }),
    );

    render(<CommandsSection note={makeNote()} />);

    await user.click(screen.getByRole("button", { name: "Add command" }));
    await user.click(screen.getByRole("button", { name: "Installed application" }));

    expect(await screen.findByRole("radiogroup", { name: "Installed applications" })).toBeVisible();
    expect(api.listInstalledApps).toHaveBeenCalledWith(false);

    await user.type(screen.getByLabelText("Search installed applications"), "code");
    expect(screen.queryByText("Notepad")).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Code/ }));

    expect(screen.getAllByText("C:\\Apps\\Code.exe").length).toBeGreaterThanOrEqual(1);

    await user.type(screen.getByLabelText("Title (optional)"), "Open editor");
    const form = screen.getByLabelText("Title (optional)").closest("form");
    expect(form).not.toBeNull();
    await user.click(within(form as HTMLFormElement).getByRole("button", { name: "Add command" }));

    await waitFor(() =>
      expect(workspace.createCommand).toHaveBeenCalledWith(1, {
        title: "Open editor",
        kind: "app",
        shell: "",
        wslDistro: "",
        cwd: "",
        commandText: "C:\\Apps\\Code.exe",
        appPath: "C:\\Apps\\Code.exe",
        appIcon: "data:image/png;base64,iVBORw0KGgo=",
        envVars: [],
      }),
    );
    expect(showNotice).toHaveBeenCalledWith("Application added.");
  });

  it("browses for an unlisted application and stores its inspected path and icon", async () => {
    const user = userEvent.setup();
    vi.mocked(openDialog).mockResolvedValue("C:\\Custom\\Tool.exe");
    const { workspace } = setup();
    workspace.createCommand.mockResolvedValue(
      makeCommand({
        id: 100,
        title: "Custom tool",
        kind: "app",
        shell: "",
        cwd: "",
        commandText: "C:\\Custom\\Tool.exe",
        appPath: "C:\\Custom\\Tool.exe",
        appIcon: "data:image/png;base64,iVBORw0KGgo=",
      }),
    );

    render(<CommandsSection note={makeNote()} />);

    await user.click(screen.getByRole("button", { name: "Add command" }));
    await user.click(screen.getByRole("button", { name: "Installed application" }));
    await screen.findByText("No applications found");
    await user.click(screen.getByRole("button", { name: "Browse for an application" }));

    await waitFor(() => expect(openDialog).toHaveBeenCalledTimes(1));
    expect(vi.mocked(openDialog).mock.calls[0]?.[0]).toMatchObject({
      directory: false,
      multiple: false,
      title: "Choose an application",
    });
    await waitFor(() => expect(api.inspectApp).toHaveBeenCalledWith("C:\\Custom\\Tool.exe"));
    expect(screen.getByText("C:\\Custom\\Tool.exe")).toBeInTheDocument();
    expect(screen.getByText("Tool")).toBeInTheDocument();
    expect(
      document.querySelector('img[src="data:image/png;base64,iVBORw0KGgo="]'),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Title (optional)"), "Custom tool");
    const form = screen.getByLabelText("Title (optional)").closest("form");
    expect(form).not.toBeNull();
    await user.click(within(form as HTMLFormElement).getByRole("button", { name: "Add command" }));

    await waitFor(() =>
      expect(workspace.createCommand).toHaveBeenCalledWith(1, {
        title: "Custom tool",
        kind: "app",
        shell: "",
        wslDistro: "",
        cwd: "",
        commandText: "C:\\Custom\\Tool.exe",
        appPath: "C:\\Custom\\Tool.exe",
        appIcon: "data:image/png;base64,iVBORw0KGgo=",
        envVars: [],
      }),
    );
  });

  it("shows an error when a browsed application path is rejected", async () => {
    const user = userEvent.setup();
    vi.mocked(openDialog).mockResolvedValue("C:\\Custom\\notes.txt");
    vi.mocked(api.inspectApp).mockRejectedValueOnce(
      new Error("This path is not an application StickyDev can open: C:\\Custom\\notes.txt"),
    );
    setup();

    render(<CommandsSection note={makeNote()} />);

    await user.click(screen.getByRole("button", { name: "Add command" }));
    await user.click(screen.getByRole("button", { name: "Installed application" }));
    await user.click(screen.getByRole("button", { name: "Browse for an application" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This path is not an application StickyDev can open",
    );
  });

  it("requires an application selection before saving", async () => {
    const user = userEvent.setup();
    const { workspace } = setup();

    render(<CommandsSection note={makeNote()} />);

    await user.click(screen.getByRole("button", { name: "Add command" }));
    await user.click(screen.getByRole("button", { name: "Installed application" }));
    const form = screen.getByLabelText("Title (optional)").closest("form");
    expect(form).not.toBeNull();
    await user.click(within(form as HTMLFormElement).getByRole("button", { name: "Add command" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Choose an installed application first.");
    expect(workspace.createCommand).not.toHaveBeenCalled();
  });

  it("shows application discovery errors with a retry action", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listInstalledApps)
      .mockRejectedValueOnce(new Error("Start menu scan failed."))
      .mockResolvedValueOnce([]);
    setup();

    render(<CommandsSection note={makeNote()} />);

    await user.click(screen.getByRole("button", { name: "Add command" }));
    await user.click(screen.getByRole("button", { name: "Installed application" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Start menu scan failed.");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("No applications found")).toBeInTheDocument();
    expect(api.listInstalledApps).toHaveBeenCalledTimes(2);
  });

  it("launches applications in order from an all-application group", async () => {
    const user = userEvent.setup();
    const first = makeCommand({
      id: 1,
      title: "Code",
      kind: "app",
      shell: "",
      cwd: "",
      commandText: "C:\\Apps\\Code.exe",
      appPath: "C:\\Apps\\Code.exe",
      groupId: 10,
      groupOrder: 0,
    });
    const second = makeCommand({
      id: 2,
      title: "Terminal",
      kind: "app",
      shell: "",
      cwd: "",
      commandText: "C:\\Apps\\Terminal.exe",
      appPath: "C:\\Apps\\Terminal.exe",
      groupId: 10,
      groupOrder: 1,
    });
    setup({ commandGroups: [makeGroup()], commands: [first, second] });

    render(<CommandsSection note={makeNote({ trustedForCommands: true })} />);

    expect(screen.getByText("2 steps, one application at a time")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Launch application WebMethod" }));

    await waitFor(() => expect(api.runAppCommand).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.runAppCommand).mock.calls).toEqual([[1], [2]]);
    await waitFor(() =>
      expect(showNotice).toHaveBeenCalledWith("Launched 2 applications for WebMethod in order."),
    );
  });
});

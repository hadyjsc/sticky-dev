import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Command, CommandGroup, Note } from "../types";
import { RunCommandGroupDialog } from "./RunCommandGroupDialog";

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
    shell: "wsl",
    wslDistro: "Ubuntu",
    cwd: "C:\\work",
    commandText: "redis-server",
    appPath: "",
    appIcon: "",
    envVars: [],
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    showOnSticky: true,
    groupId: 10,
    groupOrder: 0,
    ...overrides,
  };
}

function renderDialog(overrides: Partial<Parameters<typeof RunCommandGroupDialog>[0]> = {}) {
  const props: Parameters<typeof RunCommandGroupDialog>[0] = {
    group: makeGroup(),
    commands: [
      makeCommand(),
      makeCommand({
        id: 2,
        title: "",
        shell: "powershell",
        wslDistro: "",
        commandText: "is",
        groupOrder: 1,
        envVars: [{ key: "API_URL", value: "https://localhost:8443" }],
      }),
    ],
    mode: "tab",
    note: makeNote(),
    busy: false,
    trustChecked: false,
    onTrustChange: vi.fn(),
    onCancel: vi.fn(),
    onConfirm: vi.fn(),
    ...overrides,
  };
  const view = render(<RunCommandGroupDialog {...props} />);
  return { props, ...view };
}

describe("RunCommandGroupDialog", () => {
  it("lists ordered steps, their details, and the sequential opening rule", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    expect(
      screen.getByRole("alertdialog", { name: "Run this command group?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("WebMethod")).toBeInTheDocument();
    expect(screen.getByText("2 steps")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Each step opens a terminal tab after the previous tab finishes opening. If a step fails, later steps do not start and terminals already opened stay open.",
      ),
    ).toBeInTheDocument();

    const steps = within(screen.getByRole("list", { name: "Commands in sequence" })).getAllByRole(
      "listitem",
    );
    expect(steps).toHaveLength(2);
    expect(steps[0]).toHaveTextContent("1.");
    expect(steps[0]).toHaveTextContent("Redis");
    expect(steps[0]).toHaveTextContent("WSL · Ubuntu");
    expect(steps[0]).toHaveTextContent("C:\\work");
    expect(steps[0]).toHaveTextContent("redis-server");
    expect(steps[1]).toHaveTextContent("2.");
    expect(steps[1]).toHaveTextContent("powershell");
    expect(steps[1]).toHaveTextContent("is");

    expect(
      screen.getByRole("region", { name: "Environment variables for step 2" }),
    ).toBeInTheDocument();
    expect(screen.getByText("API_URL")).toBeInTheDocument();
    expect(screen.getByText("https://localhost:8443")).toBeInTheDocument();

    const checkbox = screen.getByRole("checkbox", { name: /Trust this note/i });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(props.onTrustChange).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole("button", { name: /Cancel/ }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /^Run group/ }));
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("shows new-window wording, hides trust for trusted notes, and supports keyboard confirm", () => {
    const { props } = renderDialog({
      mode: "new-window",
      note: makeNote({ trustedForCommands: true }),
      commands: [makeCommand()],
    });

    expect(screen.getByText("1 step")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Each step opens a new window after the previous window finishes opening. If a step fails, later steps do not start and terminals already opened stay open.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run group in new window/ })).toBeEnabled();

    const heading = screen.getByRole("heading", { name: "Run this command group?" });
    fireEvent.keyDown(heading, { key: "Enter", ctrlKey: true });
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(heading, { key: "Enter", metaKey: true });
    expect(props.onConfirm).toHaveBeenCalledTimes(2);
  });

  it("locks controls and shows step progress while busy", () => {
    const { rerender } = renderDialog({ busy: true, busyLabel: "Starting 2 of 2…" });

    expect(screen.getByRole("button", { name: /Starting 2 of 2…/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Cancel/ })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /Trust this note/i })).toBeDisabled();

    rerender(
      <RunCommandGroupDialog
        group={makeGroup()}
        commands={[makeCommand()]}
        mode="new-window"
        note={makeNote()}
        busy
        trustChecked={false}
        onTrustChange={vi.fn()}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Opening group…/ })).toBeDisabled();
  });

  it("renders nothing when there is no group to run", () => {
    renderDialog({ group: null });
    expect(
      screen.queryByRole("heading", { name: "Run this command group?" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Commands in sequence" })).not.toBeInTheDocument();
  });

  it("lists mixed shell and application steps with the matching wording", () => {
    renderDialog({
      mode: "tab",
      commands: [
        makeCommand(),
        makeCommand({
          id: 2,
          title: "Open editor",
          kind: "app",
          shell: "",
          wslDistro: "",
          cwd: "",
          commandText: "C:\\Apps\\Code.exe",
          appPath: "C:\\Apps\\Code.exe",
          appIcon: "data:image/png;base64,iVBORw0KGgo=",
          groupOrder: 1,
        }),
      ],
    });

    expect(
      screen.getByText(
        "Each shell step opens a terminal tab after the previous step finishes. Application steps open outside StickyDev. If a step fails, later steps do not start and anything already opened stays open.",
      ),
    ).toBeInTheDocument();
    const steps = within(screen.getByRole("list", { name: "Commands in sequence" })).getAllByRole(
      "listitem",
    );
    expect(steps[1]).toHaveTextContent("Open editor");
    expect(steps[1]).toHaveTextContent("app");
    expect(steps[1]).toHaveTextContent("C:\\Apps\\Code.exe");
    expect(steps[1]).not.toHaveTextContent("powershell");
  });

  it("uses launch wording for an all-application group", () => {
    renderDialog({
      mode: "app",
      commands: [
        makeCommand({
          kind: "app",
          shell: "",
          wslDistro: "",
          cwd: "",
          commandText: "C:\\Apps\\Code.exe",
          appPath: "C:\\Apps\\Code.exe",
        }),
      ],
    });

    expect(
      screen.getByRole("alertdialog", { name: "Launch this command group?" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Each application starts after the previous one launches. If a step fails, later steps do not start.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Launch group/ })).toBeEnabled();
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Command, Note } from "../types";
import { RunCommandDialog } from "./RunCommandDialog";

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

function makeCommand(overrides: Partial<Command> = {}): Command {
  return {
    id: 1,
    noteId: 1,
    title: "Echo greeting",
    kind: "shell",
    shell: "powershell",
    wslDistro: "",
    cwd: "C:\\work",
    commandText: "Write-Output 'hello'",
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

function renderDialog(overrides: Partial<Parameters<typeof RunCommandDialog>[0]> = {}) {
  const props: Parameters<typeof RunCommandDialog>[0] = {
    command: makeCommand(),
    mode: "tab",
    note: makeNote(),
    busy: false,
    error: null,
    trustChecked: false,
    onTrustChange: vi.fn(),
    onCancel: vi.fn(),
    onConfirm: vi.fn(),
    ...overrides,
  };
  const view = render(<RunCommandDialog {...props} />);
  return { props, ...view };
}

describe("RunCommandDialog", () => {
  it("shows the exact command details and requires an explicit trust choice for untrusted notes", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({
      command: makeCommand({
        title: "  Echo greeting  ",
        cwd: "C:\\Users\\dev\\project",
        commandText: "Write-Output 'hello from e2e'",
      }),
    });

    const dialog = screen.getByRole("alertdialog", { name: "Run this command?" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText("Echo greeting")).toBeInTheDocument();
    expect(screen.getByText("C:\\Users\\dev\\project")).toBeInTheDocument();
    expect(screen.getByText("Write-Output 'hello from e2e'")).toBeInTheDocument();
    expect(screen.getByText("powershell")).toBeInTheDocument();
    expect(
      screen.getByText("Output will stream to a new tab in the bottom terminal dock."),
    ).toBeInTheDocument();

    const checkbox = screen.getByRole("checkbox", { name: /Trust this note/i });
    expect(checkbox).not.toBeChecked();
    expect(
      screen.getByText(
        "Skip this dialog when you click Run in this note. Commands still never start on their own.",
      ),
    ).toBeInTheDocument();

    await user.click(checkbox);
    expect(props.onTrustChange).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole("button", { name: /Cancel/ }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /^Run/ }));
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("hides the trust option for trusted notes and shows new-window wording with WSL details", () => {
    renderDialog({
      note: makeNote({ trustedForCommands: true }),
      mode: "new-window",
      command: makeCommand({ shell: "wsl", wslDistro: "Ubuntu" }),
      error: "Could not open a new window.",
    });

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Trust this note")).not.toBeInTheDocument();
    expect(screen.getByText("WSL · Ubuntu")).toBeInTheDocument();
    expect(
      screen.getByText("A new window opens outside StickyDev and runs the command there."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run in new window/ })).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not open a new window.");
  });

  it("confirms with Ctrl+Enter and ignores the shortcut while busy", () => {
    const { props, rerender } = renderDialog();
    const heading = screen.getByRole("heading", { name: "Run this command?" });

    fireEvent.keyDown(heading, { key: "Enter" });
    expect(props.onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(heading, { key: "Enter", ctrlKey: true });
    expect(props.onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(heading, { key: "Enter", metaKey: true });
    expect(props.onConfirm).toHaveBeenCalledTimes(2);

    rerender(<RunCommandDialog {...props} busy />);
    fireEvent.keyDown(screen.getByRole("heading", { name: "Run this command?" }), {
      key: "Enter",
      ctrlKey: true,
    });
    expect(props.onConfirm).toHaveBeenCalledTimes(2);
  });

  it("disables controls and shows progress while busy", () => {
    const { rerender } = renderDialog({ busy: true, trustChecked: true });

    const runButton = screen.getByRole("button", { name: /Starting…/ });
    const cancelButton = screen.getByRole("button", { name: /Cancel/ });
    const checkbox = screen.getByRole("checkbox", { name: /Trust this note/i });
    expect(runButton).toBeDisabled();
    expect(cancelButton).toBeDisabled();
    expect(checkbox).toBeDisabled();
    expect(checkbox).toBeChecked();

    rerender(
      <RunCommandDialog
        command={makeCommand()}
        mode="new-window"
        note={makeNote()}
        busy
        error={null}
        trustChecked={false}
        onTrustChange={vi.fn()}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Opening…/ })).toBeDisabled();
  });

  it("shows environment variables when present and hides the section when empty", () => {
    const { rerender } = renderDialog();
    expect(screen.queryByRole("region", { name: "Environment variables" })).not.toBeInTheDocument();

    rerender(
      <RunCommandDialog
        command={makeCommand({
          envVars: [
            { key: "API_URL", value: "https://localhost:8443" },
            { key: "EMPTY_VALUE", value: "" },
          ],
        })}
        mode="tab"
        note={makeNote()}
        busy={false}
        error={null}
        trustChecked={false}
        onTrustChange={vi.fn()}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const section = screen.getByRole("region", { name: "Environment variables" });
    expect(section).toBeInTheDocument();
    expect(screen.getByText("API_URL")).toBeInTheDocument();
    expect(screen.getByText("https://localhost:8443")).toBeInTheDocument();
    expect(screen.getByText("EMPTY_VALUE")).toBeInTheDocument();
    expect(screen.getByText("(empty)")).toBeInTheDocument();
    expect(
      screen.getByText("Passed to the process environment. Not added to the command text."),
    ).toBeInTheDocument();
  });

  it("renders nothing when there is no command to run", () => {
    renderDialog({ command: null });
    expect(screen.queryByRole("heading", { name: "Run this command?" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("shows application details and launch wording for app commands", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({
      mode: "app",
      command: makeCommand({
        title: "Open editor",
        kind: "app",
        shell: "",
        wslDistro: "",
        cwd: "",
        commandText: "C:\\Apps\\Code.exe",
        appPath: "C:\\Apps\\Code.exe",
        appIcon: "data:image/png;base64,iVBORw0KGgo=",
        envVars: [{ key: "API_URL", value: "https://localhost:8443" }],
      }),
    });

    expect(
      screen.getByRole("alertdialog", { name: "Launch this application?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("C:\\Apps\\Code.exe")).toBeInTheDocument();
    expect(screen.getByText("app")).toBeInTheDocument();
    expect(screen.queryByText("powershell")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "The application opens outside StickyDev from its saved path. The note stays open.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Passed to the application process.")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Skip this dialog when you click Launch in this note. Applications still never start on their own.",
      ),
    ).toBeInTheDocument();
    expect(
      document.querySelector('img[src="data:image/png;base64,iVBORw0KGgo="]'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Launch/ }));
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });
});

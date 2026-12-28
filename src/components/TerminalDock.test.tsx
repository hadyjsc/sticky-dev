import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "../lib/api";
import { showNotice } from "../lib/notice";
import { useTerminal, type TerminalTab } from "../state/terminal";
import { useTheme } from "../state/theme";
import { useWorkspace } from "../state/workspace";
import { DEFAULT_SETTINGS } from "../types";
import { TerminalDock } from "./TerminalDock";

vi.mock("../state/terminal", () => ({
  useTerminal: vi.fn(),
}));

vi.mock("../state/theme", () => ({
  useTheme: vi.fn(),
}));

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

vi.mock("../lib/notice", () => ({
  showNotice: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  terminalIsRunning: vi.fn(),
  stopTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  resizeTerminal: vi.fn(),
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    loadAddon() {}
    open() {}
    onSelectionChange() {
      return { dispose: () => undefined };
    }
    attachCustomKeyEventHandler() {}
    onData() {
      return { dispose: () => undefined };
    }
    write() {}
    reset() {}
    clear() {}
    hasSelection() {
      return false;
    }
    getSelection() {
      return "";
    }
    focus() {}
    dispose() {}
  },
}));

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));

vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    onDidChangeResults() {
      return { dispose: () => undefined };
    }
    findNext() {
      return false;
    }
    findPrevious() {
      return false;
    }
    clearDecorations() {}
  },
}));

const terminalMock = vi.mocked(useTerminal);
const themeMock = vi.mocked(useTheme);
const workspaceMock = vi.mocked(useWorkspace);

function makeTab(overrides: Partial<TerminalTab> = {}): TerminalTab {
  return {
    id: "tab-1",
    sessionId: "sess-1",
    commandId: 1,
    noteId: 1,
    label: "Server",
    cwd: "C:\\work",
    shell: "powershell",
    commandText: "npm run dev",
    status: "running",
    exitCode: null,
    error: null,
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

function setup(tabs: TerminalTab[]) {
  const closeTab = vi.fn(async (): Promise<void> => undefined);
  const terminal = {
    tabs,
    activeTab: tabs[0] ?? null,
    collapsed: false,
    toggleCollapsed: vi.fn(),
    setCollapsed: vi.fn(),
    setActiveTab: vi.fn(),
    focusTab: vi.fn(),
    runCommandInTab: vi.fn(async () => undefined),
    stopTab: vi.fn(async () => undefined),
    restartTab: vi.fn(async () => undefined),
    closeTab,
    closeAllTabs: vi.fn(),
    registerSink: vi.fn(() => () => undefined),
  };
  terminalMock.mockReturnValue(terminal as unknown as ReturnType<typeof useTerminal>);
  themeMock.mockReturnValue({ theme: "dark" } as ReturnType<typeof useTheme>);
  workspaceMock.mockReturnValue({
    settings: { ...DEFAULT_SETTINGS },
    updateSettings: vi.fn(async (next: unknown) => next),
  } as unknown as ReturnType<typeof useWorkspace>);
  return { closeTab, terminal };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.terminalIsRunning).mockResolvedValue(false);
  vi.mocked(api.stopTerminal).mockResolvedValue();
  vi.mocked(api.writeTerminal).mockResolvedValue();
  vi.mocked(api.resizeTerminal).mockResolvedValue();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

describe("TerminalDock close confirmation", () => {
  it("closes a finished terminal directly without confirmation", async () => {
    const user = userEvent.setup();
    const tab = makeTab({ status: "stopped" });
    const { closeTab } = setup([tab]);

    render(<TerminalDock />);
    await user.click(screen.getByRole("button", { name: "Close terminal tab Server" }));

    await waitFor(() => expect(api.terminalIsRunning).toHaveBeenCalledWith("sess-1"));
    await waitFor(() => expect(closeTab).toHaveBeenCalledWith("tab-1"));
    expect(
      screen.queryByRole("dialog", { name: "Close running terminal?" }),
    ).not.toBeInTheDocument();
  });

  it("asks before stopping a running process and cancels without closing", async () => {
    const user = userEvent.setup();
    const { closeTab } = setup([makeTab()]);
    vi.mocked(api.terminalIsRunning).mockResolvedValue(true);

    render(<TerminalDock />);
    await user.click(screen.getByRole("button", { name: "Close terminal tab Server" }));

    const dialog = await screen.findByRole("dialog", { name: "Close running terminal?" });
    expect(
      within(dialog).getByText(
        '"Server" is still running. Confirming stops the process and its child processes, then closes this tab.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("C:\\work")).toBeInTheDocument();
    expect(within(dialog).getByText("npm run dev")).toBeInTheDocument();
    expect(closeTab).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: /Cancel/ }));
    expect(
      screen.queryByRole("dialog", { name: "Close running terminal?" }),
    ).not.toBeInTheDocument();
    expect(closeTab).not.toHaveBeenCalled();
  });

  it("terminates and closes after confirmation while locking duplicate actions", async () => {
    const user = userEvent.setup();
    const closing = deferred();
    const { closeTab } = setup([makeTab()]);
    vi.mocked(api.terminalIsRunning).mockResolvedValue(true);
    closeTab.mockReturnValue(closing.promise);

    render(<TerminalDock />);
    await user.click(screen.getByRole("button", { name: "Close terminal tab Server" }));
    const dialog = await screen.findByRole("dialog", { name: "Close running terminal?" });
    await user.click(within(dialog).getByRole("button", { name: "Stop and close tab" }));

    await waitFor(() => expect(closeTab).toHaveBeenCalledWith("tab-1"));
    expect(within(dialog).getByRole("button", { name: "Working…" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /Cancel/ })).toBeDisabled();

    await act(async () => {
      closing.resolve();
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Close running terminal?" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("keeps the dialog open and shows the error when termination fails", async () => {
    const user = userEvent.setup();
    const { closeTab } = setup([makeTab()]);
    vi.mocked(api.terminalIsRunning).mockResolvedValue(true);
    closeTab.mockRejectedValue(new Error("taskkill failed"));

    render(<TerminalDock />);
    await user.click(screen.getByRole("button", { name: "Close terminal tab Server" }));
    const dialog = await screen.findByRole("dialog", { name: "Close running terminal?" });
    await user.click(within(dialog).getByRole("button", { name: "Stop and close tab" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("taskkill failed");
    expect(screen.getByRole("dialog", { name: "Close running terminal?" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Stop and close tab" })).toBeEnabled();
  });

  it("asks before closing a tab that is still starting", async () => {
    const user = userEvent.setup();
    setup([makeTab({ status: "starting" })]);

    render(<TerminalDock />);
    await user.click(screen.getByRole("button", { name: "Close terminal tab Server" }));

    expect(
      await screen.findByRole("dialog", { name: "Close running terminal?" }),
    ).toBeInTheDocument();
    expect(api.terminalIsRunning).not.toHaveBeenCalled();
  });

  it("shows a notice when the running check fails", async () => {
    const user = userEvent.setup();
    setup([makeTab()]);
    vi.mocked(api.terminalIsRunning).mockRejectedValue(new Error("Terminal state unavailable."));

    render(<TerminalDock />);
    await user.click(screen.getByRole("button", { name: "Close terminal tab Server" }));

    await waitFor(() =>
      expect(showNotice).toHaveBeenCalledWith("Terminal state unavailable.", 4200),
    );
    expect(
      screen.queryByRole("dialog", { name: "Close running terminal?" }),
    ).not.toBeInTheDocument();
  });

  it("checks the tab being closed instead of the active tab", async () => {
    const user = userEvent.setup();
    const active = makeTab({ id: "tab-1", sessionId: "sess-1", label: "Server" });
    const other = makeTab({
      id: "tab-2",
      sessionId: "sess-2",
      commandId: 2,
      label: "Worker",
      commandText: "npm run worker",
    });
    setup([active, other]);
    vi.mocked(api.terminalIsRunning).mockResolvedValue(true);

    render(<TerminalDock />);
    await user.click(screen.getByRole("button", { name: "Close terminal tab Worker" }));

    await waitFor(() => expect(api.terminalIsRunning).toHaveBeenCalledWith("sess-2"));
    const dialog = await screen.findByRole("dialog", { name: "Close running terminal?" });
    expect(within(dialog).getByText("npm run worker")).toBeInTheDocument();
  });
});
